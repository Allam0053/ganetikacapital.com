import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { PDFDocument } from 'https://esm.sh/pdf-lib@1.17.1';
import {
  appendCertificateOfCompletion,
  PdfAuditRecord,
  PdfFieldRecord,
  PdfSignerRecord,
  rebuildEnvelopePdf,
  sha256Hex,
} from './pdf.ts';
import { EmailSendResult, sendSigningEmail } from './mailer.ts';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const BUCKET = 'lp-agreements';
const SIGNER_PALETTE = [
  '#0E233D',
  '#C4984F',
  '#1E6F5C',
  '#4A6FA5',
  '#8B4A62',
  '#6B5B95',
  '#B85D3B',
  '#3A7D44',
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function getClientIp(req: Request): string {
  const cfIp = req.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return 'unknown';
}

function decodeBase64Png(dataUrl: string): Uint8Array {
  const trimmed = String(dataUrl || '').trim();
  const match = trimmed.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Signature image must be a valid PNG data URL.');
  }
  const binary = atob(match[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.byteLength > 2 * 1024 * 1024) {
    throw new Error('Signature image exceeds 2 MB limit.');
  }
  return bytes;
}

function sanitizeSignerForViewer(
  signer: Record<string, unknown>,
  isAdmin: boolean
): Record<string, unknown> {
  if (isAdmin) return signer;
  const copy = { ...signer };
  delete copy.signer_ip;
  delete copy.signer_user_agent;
  return copy;
}

function sanitizeAuditForViewer(
  ev: Record<string, unknown>,
  isAdmin: boolean
): Record<string, unknown> {
  if (isAdmin) return ev;
  const copy = { ...ev };
  delete copy.ip_address;
  delete copy.user_agent;
  return copy;
}

interface IncomingSigner {
  client_id?: string;
  email: string;
  full_name: string;
  role: 'gp' | 'lp';
  color_hex?: string;
  sign_order: number;
}

interface IncomingField {
  signer_client_id?: string;
  signer_email?: string;
  field_type: 'signature' | 'initials' | 'date' | 'name' | 'text';
  label?: string;
  page_number: number;
  x_pct: number;
  y_pct: number;
  w_pct: number;
  h_pct: number;
  required?: boolean;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ error: 'Server environment is missing Supabase credentials.' }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return jsonResponse({ error: 'Missing authorization token.' }, 401);
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user?.email) {
      return jsonResponse({ error: 'Invalid or expired session.' }, 401);
    }

    const callerEmail = userData.user.email.toLowerCase();
    const clientIp = getClientIp(req);
    const userAgent = req.headers.get('user-agent') || 'unknown';

    // Check admin status
    const { data: adminRow, error: adminErr } = await supabaseAdmin
      .from('approved_partners')
      .select('email, is_admin')
      .ilike('email', callerEmail)
      .maybeSingle();
    if (adminErr) throw adminErr;
    const isAdmin = Boolean(adminRow?.is_admin);

    const body = await req.json();
    const action = String(body?.action || '');

    async function logAudit(
      envelopeId: string,
      eventType: string,
      metadata: Record<string, unknown> = {}
    ) {
      const { error } = await supabaseAdmin.from('envelope_audit_events').insert({
        envelope_id: envelopeId,
        actor_email: callerEmail,
        event_type: eventType,
        ip_address: clientIp,
        user_agent: userAgent,
        metadata,
      });
      if (error) {
        console.error('Audit log insert warning:', error.message);
      }
    }

    async function getGpEmails(envelopeSigners: PdfSignerRecord[]): Promise<string[]> {
      const gpSet = new Set<string>();
      for (const s of envelopeSigners) {
        if (s.role === 'gp') gpSet.add(s.email.toLowerCase());
      }
      const { data: admins } = await supabaseAdmin
        .from('approved_partners')
        .select('email')
        .eq('is_admin', true);
      for (const a of admins || []) {
        if (a.email) gpSet.add(String(a.email).toLowerCase());
      }
      return Array.from(gpSet);
    }

    async function dispatchInitialEmails(envelopeId: string): Promise<EmailSendResult[]> {
      const { data: env } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .single();
      const { data: signers } = await supabaseAdmin
        .from('envelope_signers')
        .select('*')
        .eq('envelope_id', envelopeId)
        .order('sign_order', { ascending: true });

      const allSigners = signers || [];
      const results: EmailSendResult[] = [];
      const totalSigners = allSigners.length;
      const signedCount = allSigners.filter((s) => s.status === 'signed').length;

      for (const s of allSigners) {
        if (s.status === 'pending') {
          const res = await sendSigningEmail({
            to: s.email,
            recipientName: s.full_name,
            template: 'your_turn',
            envelopeId,
            envelopeTitle: env.title,
            signingMode: env.signing_mode,
            signedCount,
            totalSigners,
            signOrder: s.sign_order,
            customMessage: env.message,
          });
          results.push(res);
          await supabaseAdmin
            .from('envelope_signers')
            .update({ notified_at: new Date().toISOString() })
            .eq('id', s.id);
        } else if (s.status === 'waiting') {
          const res = await sendSigningEmail({
            to: s.email,
            recipientName: s.full_name,
            template: 'progress_fyi',
            envelopeId,
            envelopeTitle: env.title,
            signingMode: env.signing_mode,
            signedCount,
            totalSigners,
            signOrder: s.sign_order,
            customMessage: env.message,
          });
          results.push(res);
        }
      }
      return results;
    }

    // ==================== ACTIONS ====================

    if (action === 'list_partners') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const { data, error } = await supabaseAdmin
        .from('approved_partners')
        .select('email, full_name, is_admin')
        .order('email', { ascending: true });
      if (error) {
        if (error.code === '42703' || String(error.message || '').includes('full_name')) {
          const { data: fallbackData, error: fbErr } = await supabaseAdmin
            .from('approved_partners')
            .select('email, is_admin')
            .order('email', { ascending: true });
          if (fbErr) throw fbErr;
          return jsonResponse({
            partners: (fallbackData || []).map((p) => ({
              email: p.email,
              full_name: null,
              is_admin: p.is_admin,
            })),
            needs_name_migration: true,
          });
        }
        throw error;
      }
      return jsonResponse({ partners: data || [], needs_name_migration: false });
    }

    if (action === 'upsert_partner') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const email = String(body?.email || '').trim().toLowerCase();
      const fullName = String(body?.full_name || '').trim();
      const partnerIsAdmin = Boolean(body?.is_admin);
      if (!email || !email.includes('@')) {
        return jsonResponse({ error: 'Please enter a valid Google email address.' }, 400);
      }
      if (!fullName) {
        return jsonResponse({ error: 'Please enter the partner\'s full legal name.' }, 400);
      }

      const { data: existingRow } = await supabaseAdmin
        .from('approved_partners')
        .select('email')
        .ilike('email', email)
        .maybeSingle();

      if (existingRow) {
        const { error: upErr } = await supabaseAdmin
          .from('approved_partners')
          .update({ full_name: fullName, is_admin: partnerIsAdmin })
          .eq('email', existingRow.email);
        if (upErr) {
          if (upErr.code === '42703' || String(upErr.message || '').includes('full_name')) {
            return jsonResponse({
              error: 'Missing full_name column. Run supabase/migrations/20261231_partner_names.sql in Supabase SQL Editor first.',
            }, 400);
          }
          throw upErr;
        }
      } else {
        const { error: insErr } = await supabaseAdmin
          .from('approved_partners')
          .insert({ email, full_name: fullName, is_admin: partnerIsAdmin });
        if (insErr) {
          if (insErr.code === '42703' || String(insErr.message || '').includes('full_name')) {
            return jsonResponse({
              error: 'Missing full_name column. Run supabase/migrations/20261231_partner_names.sql in Supabase SQL Editor first.',
            }, 400);
          }
          throw insErr;
        }
      }
      return jsonResponse({ ok: true, email, full_name: fullName, is_admin: partnerIsAdmin });
    }

    if (action === 'delete_partner') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const email = String(body?.email || '').trim().toLowerCase();
      if (!email) return jsonResponse({ error: 'Partner email is required.' }, 400);
      if (email === callerEmail) {
        return jsonResponse({ error: 'You cannot remove your own active administrator account.' }, 400);
      }
      const { error: delErr } = await supabaseAdmin
        .from('approved_partners')
        .delete()
        .ilike('email', email);
      if (delErr) throw delErr;
      return jsonResponse({ ok: true });
    }

    if (action === 'test_email') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const recipient = String(body?.to || callerEmail).trim().toLowerCase();
      const result = await sendSigningEmail({
        to: recipient,
        recipientName: 'Administrator',
        template: 'reminder',
        envelopeId: 'test-email',
        envelopeTitle: 'SMTP Connectivity Test — Ganetika Portal',
        signingMode: 'sequential',
        signedCount: 0,
        totalSigners: 1,
      });
      return jsonResponse({ ok: result.sent, result });
    }

    if (action === 'list_envelopes') {
      let envelopeRows: Record<string, unknown>[] = [];
      if (isAdmin) {
        const { data, error } = await supabaseAdmin
          .from('signing_envelopes')
          .select('*')
          .order('created_at', { ascending: false });
        if (error) throw error;
        envelopeRows = data || [];
      } else {
        const { data: mySigners, error: sErr } = await supabaseAdmin
          .from('envelope_signers')
          .select('envelope_id')
          .ilike('email', callerEmail);
        if (sErr) throw sErr;

        const envIds = Array.from(new Set((mySigners || []).map((r) => r.envelope_id)));
        if (envIds.length === 0) {
          return jsonResponse({ envelopes: [], is_admin: false });
        }

        const { data, error } = await supabaseAdmin
          .from('signing_envelopes')
          .select('*')
          .in('id', envIds)
          .neq('status', 'draft')
          .order('created_at', { ascending: false });
        if (error) throw error;
        envelopeRows = data || [];
      }

      if (envelopeRows.length === 0) {
        return jsonResponse({ envelopes: [], is_admin: isAdmin });
      }

      const ids = envelopeRows.map((e) => e.id as string);
      const { data: allSigners, error: signersErr } = await supabaseAdmin
        .from('envelope_signers')
        .select('*')
        .in('envelope_id', ids)
        .order('sign_order', { ascending: true });
      if (signersErr) throw signersErr;

      const signersByEnv = new Map<string, Record<string, unknown>[]>();
      for (const s of allSigners || []) {
        const list = signersByEnv.get(s.envelope_id) || [];
        list.push(sanitizeSignerForViewer(s, isAdmin));
        signersByEnv.set(s.envelope_id, list);
      }

      const enriched = envelopeRows.map((e) => {
        const signers = signersByEnv.get(e.id as string) || [];
        const mySigner = signers.find(
          (s) => String(s.email).toLowerCase() === callerEmail
        ) || null;
        return {
          ...e,
          signers,
          my_signer: mySigner,
        };
      });

      return jsonResponse({ envelopes: enriched, is_admin: isAdmin });
    }

    if (action === 'create_envelope') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);

      const title = String(body?.title || '').trim();
      const message = body?.message ? String(body.message).trim() : null;
      const signingMode = body?.signing_mode === 'parallel' ? 'parallel' : 'sequential';
      const draftFilePath = String(body?.draft_file_path || '').trim();
      const sendNow = Boolean(body?.send_now);
      const incomingSigners: IncomingSigner[] = Array.isArray(body?.signers) ? body.signers : [];
      const incomingFields: IncomingField[] = Array.isArray(body?.fields) ? body.fields : [];

      if (!title) return jsonResponse({ error: 'Agreement title is required.' }, 400);
      if (!draftFilePath.startsWith('drafts/')) {
        return jsonResponse({ error: 'Invalid uploaded draft file path.' }, 400);
      }
      if (incomingSigners.length === 0) {
        return jsonResponse({ error: 'At least one signer is required.' }, 400);
      }

      const seenEmails = new Set<string>();
      for (const s of incomingSigners) {
        const em = String(s.email || '').trim().toLowerCase();
        if (!em || !em.includes('@')) {
          return jsonResponse({ error: `Invalid signer email: ${s.email}` }, 400);
        }
        if (seenEmails.has(em)) {
          return jsonResponse({ error: `Duplicate signer email: ${em}` }, 400);
        }
        seenEmails.add(em);
      }

      // Download & validate draft PDF
      const { data: draftBlob, error: dlErr } = await supabaseAdmin.storage
        .from(BUCKET)
        .download(draftFilePath);
      if (dlErr || !draftBlob) {
        return jsonResponse({ error: 'Unable to locate uploaded draft PDF.' }, 400);
      }

      const pdfBytes = new Uint8Array(await draftBlob.arrayBuffer());
      const parsedDoc = await PDFDocument.load(pdfBytes);
      const pageCount = parsedDoc.getPageCount();
      const originalSha = await sha256Hex(pdfBytes);

      const envelopeId = crypto.randomUUID();
      const originalPath = `envelopes/${envelopeId}/original.pdf`;
      const currentPath = `envelopes/${envelopeId}/current.pdf`;

      const { error: upOrigErr } = await supabaseAdmin.storage
        .from(BUCKET)
        .upload(originalPath, pdfBytes, { contentType: 'application/pdf', upsert: true });
      if (upOrigErr) throw upOrigErr;

      const { error: upCurrErr } = await supabaseAdmin.storage
        .from(BUCKET)
        .upload(currentPath, pdfBytes, { contentType: 'application/pdf', upsert: true });
      if (upCurrErr) throw upCurrErr;

      // Remove temporary draft upload
      await supabaseAdmin.storage.from(BUCKET).remove([draftFilePath]);

      const nowIso = new Date().toISOString();
      const { data: createdEnv, error: envErr } = await supabaseAdmin
        .from('signing_envelopes')
        .insert({
          id: envelopeId,
          title,
          message,
          signing_mode: signingMode,
          status: sendNow ? 'in_progress' : 'draft',
          original_file_path: originalPath,
          current_file_path: currentPath,
          original_sha256: originalSha,
          page_count: pageCount,
          created_by: callerEmail,
          sent_at: sendNow ? nowIso : null,
        })
        .select('*')
        .single();
      if (envErr) throw envErr;

      const sortedIncoming = [...incomingSigners].sort(
        (a, b) => Number(a.sign_order || 1) - Number(b.sign_order || 1)
      );
      const minOrder = Number(sortedIncoming[0]?.sign_order || 1);

      const signerRows = sortedIncoming.map((s, idx) => {
        const order = signingMode === 'sequential' ? idx + 1 : Number(s.sign_order || idx + 1);
        let status = 'draft';
        if (sendNow) {
          if (signingMode === 'parallel') {
            status = 'pending';
          } else {
            status = idx === 0 || order === minOrder ? 'pending' : 'waiting';
          }
        }
        return {
          envelope_id: envelopeId,
          email: String(s.email).trim().toLowerCase(),
          full_name: String(s.full_name || s.email).trim(),
          role: s.role === 'gp' ? 'gp' : 'lp',
          color_hex: s.color_hex || SIGNER_PALETTE[idx % SIGNER_PALETTE.length],
          sign_order: order,
          status,
        };
      });

      const { data: insertedSigners, error: sInsErr } = await supabaseAdmin
        .from('envelope_signers')
        .insert(signerRows)
        .select('*');
      if (sInsErr) throw sInsErr;

      const signerIdByEmail = new Map<string, string>();
      const signerIdByClientId = new Map<string, string>();
      for (let i = 0; i < (insertedSigners || []).length; i++) {
        const ins = insertedSigners![i];
        signerIdByEmail.set(ins.email.toLowerCase(), ins.id);
        const origClientId = sortedIncoming[i]?.client_id;
        if (origClientId) signerIdByClientId.set(origClientId, ins.id);
      }

      if (incomingFields.length > 0) {
        const fieldRows = incomingFields
          .map((f) => {
            const targetSignerId =
              (f.signer_client_id && signerIdByClientId.get(f.signer_client_id)) ||
              (f.signer_email && signerIdByEmail.get(f.signer_email.toLowerCase()));
            if (!targetSignerId) return null;
            return {
              envelope_id: envelopeId,
              signer_id: targetSignerId,
              field_type: f.field_type,
              label: f.label || null,
              page_number: Math.max(1, Math.min(pageCount, Number(f.page_number || 1))),
              x_pct: Math.max(0, Math.min(99, Number(f.x_pct))),
              y_pct: Math.max(0, Math.min(99, Number(f.y_pct))),
              w_pct: Math.max(1, Math.min(100, Number(f.w_pct))),
              h_pct: Math.max(1, Math.min(100, Number(f.h_pct))),
              required: f.required !== false,
            };
          })
          .filter(Boolean);

        if (fieldRows.length > 0) {
          const { error: fInsErr } = await supabaseAdmin
            .from('envelope_fields')
            .insert(fieldRows);
          if (fInsErr) throw fInsErr;
        }
      }

      await logAudit(envelopeId, 'envelope.created', {
        title,
        signing_mode: signingMode,
        signer_count: signerRows.length,
        field_count: incomingFields.length,
      });

      let emailResults: EmailSendResult[] = [];
      if (sendNow) {
        await logAudit(envelopeId, 'envelope.sent', { signing_mode: signingMode });
        emailResults = await dispatchInitialEmails(envelopeId);
      }

      return jsonResponse({
        envelope: createdEnv,
        signers: insertedSigners,
        email_results: emailResults,
      });
    }

    if (action === 'update_draft_envelope') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const envelopeId = String(body?.envelope_id || '').trim();
      if (!envelopeId) return jsonResponse({ error: 'envelope_id is required.' }, 400);

      const { data: existing, error: exErr } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .single();
      if (exErr || !existing) return jsonResponse({ error: 'Envelope not found.' }, 404);
      if (existing.status !== 'draft') {
        return jsonResponse({ error: 'Only draft envelopes can be edited.' }, 400);
      }

      const title = String(body?.title || existing.title).trim();
      const message = body?.message !== undefined ? (body.message ? String(body.message).trim() : null) : existing.message;
      const signingMode = body?.signing_mode === 'parallel' ? 'parallel' : 'sequential';
      const sendNow = Boolean(body?.send_now);
      const draftFilePath = body?.draft_file_path ? String(body.draft_file_path).trim() : null;
      const incomingSigners: IncomingSigner[] = Array.isArray(body?.signers) ? body.signers : [];
      const incomingFields: IncomingField[] = Array.isArray(body?.fields) ? body.fields : [];

      if (incomingSigners.length === 0) {
        return jsonResponse({ error: 'At least one signer is required.' }, 400);
      }

      let pageCount = existing.page_count;
      let originalSha = existing.original_sha256;

      if (draftFilePath && draftFilePath.startsWith('drafts/')) {
        const { data: draftBlob, error: dlErr } = await supabaseAdmin.storage
          .from(BUCKET)
          .download(draftFilePath);
        if (dlErr || !draftBlob) {
          return jsonResponse({ error: 'Unable to locate uploaded draft PDF.' }, 400);
        }
        const pdfBytes = new Uint8Array(await draftBlob.arrayBuffer());
        const parsedDoc = await PDFDocument.load(pdfBytes);
        pageCount = parsedDoc.getPageCount();
        originalSha = await sha256Hex(pdfBytes);

        await supabaseAdmin.storage
          .from(BUCKET)
          .upload(existing.original_file_path, pdfBytes, { contentType: 'application/pdf', upsert: true });
        await supabaseAdmin.storage
          .from(BUCKET)
          .upload(existing.current_file_path, pdfBytes, { contentType: 'application/pdf', upsert: true });
        await supabaseAdmin.storage.from(BUCKET).remove([draftFilePath]);
      }

      const nowIso = new Date().toISOString();
      const { data: updatedEnv, error: upErr } = await supabaseAdmin
        .from('signing_envelopes')
        .update({
          title,
          message,
          signing_mode: signingMode,
          status: sendNow ? 'in_progress' : 'draft',
          page_count: pageCount,
          original_sha256: originalSha,
          sent_at: sendNow ? nowIso : null,
        })
        .eq('id', envelopeId)
        .select('*')
        .single();
      if (upErr) throw upErr;

      // Replace signers and fields cleanly on draft
      await supabaseAdmin.from('envelope_fields').delete().eq('envelope_id', envelopeId);
      await supabaseAdmin.from('envelope_signers').delete().eq('envelope_id', envelopeId);

      const sortedIncoming = [...incomingSigners].sort(
        (a, b) => Number(a.sign_order || 1) - Number(b.sign_order || 1)
      );

      const signerRows = sortedIncoming.map((s, idx) => {
        const order = signingMode === 'sequential' ? idx + 1 : Number(s.sign_order || idx + 1);
        let status = 'draft';
        if (sendNow) {
          status = signingMode === 'parallel' ? 'pending' : idx === 0 ? 'pending' : 'waiting';
        }
        return {
          envelope_id: envelopeId,
          email: String(s.email).trim().toLowerCase(),
          full_name: String(s.full_name || s.email).trim(),
          role: s.role === 'gp' ? 'gp' : 'lp',
          color_hex: s.color_hex || SIGNER_PALETTE[idx % SIGNER_PALETTE.length],
          sign_order: order,
          status,
        };
      });

      const { data: insertedSigners, error: sInsErr } = await supabaseAdmin
        .from('envelope_signers')
        .insert(signerRows)
        .select('*');
      if (sInsErr) throw sInsErr;

      const signerIdByEmail = new Map<string, string>();
      const signerIdByClientId = new Map<string, string>();
      for (let i = 0; i < (insertedSigners || []).length; i++) {
        const ins = insertedSigners![i];
        signerIdByEmail.set(ins.email.toLowerCase(), ins.id);
        const origClientId = sortedIncoming[i]?.client_id;
        if (origClientId) signerIdByClientId.set(origClientId, ins.id);
      }

      if (incomingFields.length > 0) {
        const fieldRows = incomingFields
          .map((f) => {
            const targetSignerId =
              (f.signer_client_id && signerIdByClientId.get(f.signer_client_id)) ||
              (f.signer_email && signerIdByEmail.get(f.signer_email.toLowerCase()));
            if (!targetSignerId) return null;
            return {
              envelope_id: envelopeId,
              signer_id: targetSignerId,
              field_type: f.field_type,
              label: f.label || null,
              page_number: Math.max(1, Math.min(pageCount, Number(f.page_number || 1))),
              x_pct: Math.max(0, Math.min(99, Number(f.x_pct))),
              y_pct: Math.max(0, Math.min(99, Number(f.y_pct))),
              w_pct: Math.max(1, Math.min(100, Number(f.w_pct))),
              h_pct: Math.max(1, Math.min(100, Number(f.h_pct))),
              required: f.required !== false,
            };
          })
          .filter(Boolean);

        if (fieldRows.length > 0) {
          const { error: fInsErr } = await supabaseAdmin
            .from('envelope_fields')
            .insert(fieldRows);
          if (fInsErr) throw fInsErr;
        }
      }

      await logAudit(envelopeId, 'envelope.draft_updated', { send_now: sendNow });

      let emailResults: EmailSendResult[] = [];
      if (sendNow) {
        await logAudit(envelopeId, 'envelope.sent', { signing_mode: signingMode });
        emailResults = await dispatchInitialEmails(envelopeId);
      }

      return jsonResponse({
        envelope: updatedEnv,
        signers: insertedSigners,
        email_results: emailResults,
      });
    }

    if (action === 'send_draft_envelope') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const envelopeId = String(body?.envelope_id || '').trim();
      const { data: env, error: eErr } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .single();
      if (eErr || !env) return jsonResponse({ error: 'Envelope not found.' }, 404);
      if (env.status !== 'draft') {
        return jsonResponse({ error: 'Only draft envelopes can be sent.' }, 400);
      }

      const { data: signers } = await supabaseAdmin
        .from('envelope_signers')
        .select('*')
        .eq('envelope_id', envelopeId)
        .order('sign_order', { ascending: true });
      if (!signers || signers.length === 0) {
        return jsonResponse({ error: 'Cannot send an envelope with no signers.' }, 400);
      }

      await supabaseAdmin
        .from('signing_envelopes')
        .update({ status: 'in_progress', sent_at: new Date().toISOString() })
        .eq('id', envelopeId);

      for (let i = 0; i < signers.length; i++) {
        const s = signers[i];
        const nextStatus =
          env.signing_mode === 'parallel' ? 'pending' : i === 0 ? 'pending' : 'waiting';
        await supabaseAdmin
          .from('envelope_signers')
          .update({ status: nextStatus })
          .eq('id', s.id);
      }

      await logAudit(envelopeId, 'envelope.sent', { signing_mode: env.signing_mode });
      const emailResults = await dispatchInitialEmails(envelopeId);
      return jsonResponse({ ok: true, email_results: emailResults });
    }

    if (action === 'delete_draft_envelope') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const envelopeId = String(body?.envelope_id || '').trim();
      const { data: env } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .single();
      if (!env) return jsonResponse({ error: 'Envelope not found.' }, 404);
      if (env.status !== 'draft') {
        return jsonResponse({ error: 'Only draft envelopes can be deleted with this action.' }, 400);
      }

      await supabaseAdmin.storage
        .from(BUCKET)
        .remove([env.original_file_path, env.current_file_path].filter(Boolean));
      const { error: delErr } = await supabaseAdmin
        .from('signing_envelopes')
        .delete()
        .eq('id', envelopeId);
      if (delErr) {
        if (String(delErr.message || '').includes('append-only')) {
          return jsonResponse({
            error: 'Run this 1-line SQL in Supabase SQL Editor (Database) first: drop trigger if exists trg_prevent_audit_mutation on public.envelope_audit_events;',
          }, 400);
        }
        throw delErr;
      }
      return jsonResponse({ ok: true });
    }

    if (action === 'delete_envelope') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const envelopeId = String(body?.envelope_id || '').trim();
      if (!envelopeId) return jsonResponse({ error: 'envelope_id is required.' }, 400);

      const { data: env } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .maybeSingle();
      if (!env) return jsonResponse({ error: 'Envelope not found.' }, 404);

      const { data: signers } = await supabaseAdmin
        .from('envelope_signers')
        .select('signature_image_path, initials_image_path')
        .eq('envelope_id', envelopeId);

      const storagePaths = new Set<string>();
      for (const p of [env.original_file_path, env.current_file_path, env.final_file_path]) {
        if (p) storagePaths.add(p);
      }
      for (const s of signers || []) {
        if (s.signature_image_path) storagePaths.add(s.signature_image_path);
        if (s.initials_image_path) storagePaths.add(s.initials_image_path);
      }

      // Delete DB row first so if the append-only trigger blocks deletion we keep storage files intact
      const { error: delErr } = await supabaseAdmin
        .from('signing_envelopes')
        .delete()
        .eq('id', envelopeId);
      if (delErr) {
        if (String(delErr.message || '').includes('append-only')) {
          return jsonResponse({
            error: 'Cannot delete yet because envelope_audit_events has the append-only trigger. Run this 1-line SQL in Supabase SQL Editor (Database): drop trigger if exists trg_prevent_audit_mutation on public.envelope_audit_events;',
          }, 400);
        }
        throw delErr;
      }

      if (storagePaths.size > 0) {
        await supabaseAdmin.storage.from(BUCKET).remove(Array.from(storagePaths));
      }

      return jsonResponse({ ok: true });
    }

    if (action === 'get_envelope_detail') {
      const envelopeId = String(body?.envelope_id || '').trim();
      if (!envelopeId) return jsonResponse({ error: 'envelope_id is required.' }, 400);

      const { data: env, error: envErr } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .maybeSingle();
      if (envErr) throw envErr;
      if (!env) return jsonResponse({ error: 'Agreement not found.' }, 404);

      const { data: signers, error: sErr } = await supabaseAdmin
        .from('envelope_signers')
        .select('*')
        .eq('envelope_id', envelopeId)
        .order('sign_order', { ascending: true });
      if (sErr) throw sErr;

      const mySigner = (signers || []).find(
        (s) => s.email.toLowerCase() === callerEmail
      ) || null;

      if (!isAdmin && (!mySigner || env.status === 'draft')) {
        return jsonResponse({ error: 'You are not authorized to access this agreement.' }, 403);
      }

      // Log first view for this signer
      if (mySigner && !mySigner.viewed_at && env.status === 'in_progress') {
        const viewedAt = new Date().toISOString();
        await supabaseAdmin
          .from('envelope_signers')
          .update({ viewed_at: viewedAt })
          .eq('id', mySigner.id)
          .is('viewed_at', null);
        mySigner.viewed_at = viewedAt;
        await logAudit(envelopeId, 'envelope.viewed', { signer_role: mySigner.role });
      }

      const { data: fields, error: fErr } = await supabaseAdmin
        .from('envelope_fields')
        .select('*')
        .eq('envelope_id', envelopeId)
        .order('page_number', { ascending: true });
      if (fErr) throw fErr;

      const { data: auditEvents } = await supabaseAdmin
        .from('envelope_audit_events')
        .select('*')
        .eq('envelope_id', envelopeId)
        .order('created_at', { ascending: true });

      const pdfPath = env.final_file_path || env.current_file_path;
      const { data: signedUrlData, error: urlErr } = await supabaseAdmin.storage
        .from(BUCKET)
        .createSignedUrl(pdfPath, 300);
      if (urlErr) throw urlErr;

      const isMyTurn = Boolean(
        mySigner && env.status === 'in_progress' && mySigner.status === 'pending'
      );

      return jsonResponse({
        envelope: env,
        signers: (signers || []).map((s) => sanitizeSignerForViewer(s, isAdmin)),
        fields: fields || [],
        audit_events: (auditEvents || []).map((ev) => sanitizeAuditForViewer(ev, isAdmin)),
        pdf_url: signedUrlData.signedUrl,
        my_signer: mySigner ? sanitizeSignerForViewer(mySigner, isAdmin) : null,
        is_my_turn: isMyTurn,
        is_admin: isAdmin,
      });
    }

    if (action === 'submit_signature') {
      const envelopeId = String(body?.envelope_id || '').trim();
      const consentAccepted = Boolean(body?.consent_accepted);
      const signatureDataUrl = body?.signature_data_url ? String(body.signature_data_url) : null;
      const initialsDataUrl = body?.initials_data_url ? String(body.initials_data_url) : null;
      const fieldValues: Record<string, string> = body?.field_values && typeof body.field_values === 'object'
        ? body.field_values
        : {};

      if (!envelopeId) return jsonResponse({ error: 'envelope_id is required.' }, 400);
      if (!consentAccepted) {
        return jsonResponse({ error: 'You must accept the Electronic Signature Disclosure before signing.' }, 400);
      }

      const lockToken = crypto.randomUUID();
      let lockAcquired = false;
      for (let attempt = 0; attempt < 6; attempt++) {
        const { data: claimed, error: claimErr } = await supabaseAdmin.rpc(
          'claim_envelope_lock',
          {
            p_envelope_id: envelopeId,
            p_token: lockToken,
            p_ttl_seconds: 45,
          }
        );
        if (claimErr) throw claimErr;
        if (claimed) {
          lockAcquired = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      if (!lockAcquired) {
        return jsonResponse({
          error: 'Another signature is currently being processed on this agreement. Please retry in a moment.',
        }, 409);
      }

      try {
        const { data: env, error: envErr } = await supabaseAdmin
          .from('signing_envelopes')
          .select('*')
          .eq('id', envelopeId)
          .single();
        if (envErr || !env) return jsonResponse({ error: 'Agreement not found.' }, 404);
        if (env.status !== 'in_progress') {
          return jsonResponse({ error: `This agreement is ${env.status} and cannot be signed.` }, 400);
        }

        const { data: signers, error: sErr } = await supabaseAdmin
          .from('envelope_signers')
          .select('*')
          .eq('envelope_id', envelopeId)
          .order('sign_order', { ascending: true });
        if (sErr) throw sErr;

        const allSigners: PdfSignerRecord[] = signers || [];
        const mySigner = allSigners.find((s) => s.email.toLowerCase() === callerEmail);
        if (!mySigner) {
          return jsonResponse({ error: 'You are not a designated signer on this agreement.' }, 403);
        }
        if (mySigner.status === 'signed') {
          return jsonResponse({ error: 'You have already signed this agreement.' }, 400);
        }
        if (mySigner.status !== 'pending') {
          return jsonResponse({ error: 'It is not your turn to sign yet.' }, 409);
        }

        if (env.signing_mode === 'sequential') {
          const priorUnsigned = allSigners.find(
            (s) => s.sign_order < mySigner.sign_order && s.status !== 'signed'
          );
          if (priorUnsigned) {
            return jsonResponse({
              error: `Waiting on ${priorUnsigned.full_name} (#${priorUnsigned.sign_order}) to sign first.`,
            }, 409);
          }
        }

        const { data: fields, error: fErr } = await supabaseAdmin
          .from('envelope_fields')
          .select('*')
          .eq('envelope_id', envelopeId);
        if (fErr) throw fErr;

        const allFields: PdfFieldRecord[] = fields || [];
        const myFields = allFields.filter((f) => f.signer_id === mySigner.id);
        const needsSig = myFields.some((f) => f.field_type === 'signature');
        const needsInit = myFields.some((f) => f.field_type === 'initials');

        let sigPath = mySigner.signature_image_path;
        let initPath = mySigner.initials_image_path;

        if (needsSig || signatureDataUrl) {
          if (!signatureDataUrl) {
            return jsonResponse({ error: 'Please draw, type, or upload your signature.' }, 400);
          }
          const sigBytes = decodeBase64Png(signatureDataUrl);
          sigPath = `envelopes/${envelopeId}/signatures/${mySigner.id}_sig.png`;
          const { error: upSigErr } = await supabaseAdmin.storage
            .from(BUCKET)
            .upload(sigPath, sigBytes, { contentType: 'image/png', upsert: true });
          if (upSigErr) throw upSigErr;
        }

        if (initialsDataUrl) {
          const initBytes = decodeBase64Png(initialsDataUrl);
          initPath = `envelopes/${envelopeId}/signatures/${mySigner.id}_init.png`;
          const { error: upInitErr } = await supabaseAdmin.storage
            .from(BUCKET)
            .upload(initPath, initBytes, { contentType: 'image/png', upsert: true });
          if (upInitErr) throw upInitErr;
        } else if (needsInit && !sigPath) {
          return jsonResponse({ error: 'Please provide your initials or signature.' }, 400);
        }

        const nowIso = new Date().toISOString();
        const dateStr = nowIso.slice(0, 10);

        for (const f of myFields) {
          let resolvedValue: string | null = null;
          if (f.field_type === 'signature') {
            resolvedValue = 'SIGNED';
          } else if (f.field_type === 'initials') {
            resolvedValue = 'INITIALED';
          } else if (f.field_type === 'date') {
            resolvedValue = dateStr;
          } else {
            const submitted = String(fieldValues[f.id] ?? '').trim();
            if (f.field_type === 'name' && !submitted) {
              resolvedValue = mySigner.full_name;
            } else {
              resolvedValue = submitted;
            }
            if ((f as unknown as { required?: boolean }).required !== false && !resolvedValue) {
              return jsonResponse({
                error: `Please complete required field "${f.label || f.field_type}".`,
              }, 400);
            }
          }

          f.value = resolvedValue;
          const { error: fUpErr } = await supabaseAdmin
            .from('envelope_fields')
            .update({ value: resolvedValue, filled_at: nowIso })
            .eq('id', f.id);
          if (fUpErr) throw fUpErr;
        }

        // Update current signer record
        const { error: sUpErr } = await supabaseAdmin
          .from('envelope_signers')
          .update({
            status: 'signed',
            consent_accepted_at: nowIso,
            signed_at: nowIso,
            signer_ip: clientIp,
            signer_user_agent: userAgent,
            signature_image_path: sigPath,
            initials_image_path: initPath,
          })
          .eq('id', mySigner.id);
        if (sUpErr) throw sUpErr;

        mySigner.status = 'signed';
        mySigner.signed_at = nowIso;
        mySigner.signer_ip = clientIp;
        mySigner.signature_image_path = sigPath;
        mySigner.initials_image_path = initPath;

        await logAudit(envelopeId, 'signer.consent_accepted', {
          signer_id: mySigner.id,
          sign_order: mySigner.sign_order,
        });
        await logAudit(envelopeId, 'signer.signed', {
          signer_id: mySigner.id,
          full_name: mySigner.full_name,
          role: mySigner.role,
          sign_order: mySigner.sign_order,
        });

        // Download original.pdf and all signed signature/initials PNGs
        const { data: origBlob, error: origErr } = await supabaseAdmin.storage
          .from(BUCKET)
          .download(env.original_file_path);
        if (origErr || !origBlob) throw origErr || new Error('Missing original PDF.');
        const origBytes = new Uint8Array(await origBlob.arrayBuffer());

        const imageBytesMap = new Map<string, Uint8Array>();
        for (const s of allSigners) {
          if (s.status !== 'signed') continue;
          for (const path of [s.signature_image_path, s.initials_image_path]) {
            if (path && !imageBytesMap.has(path)) {
              const { data: imgBlob } = await supabaseAdmin.storage.from(BUCKET).download(path);
              if (imgBlob) {
                imageBytesMap.set(path, new Uint8Array(await imgBlob.arrayBuffer()));
              }
            }
          }
        }

        const rebuiltDoc = await rebuildEnvelopePdf(origBytes, allSigners, allFields, imageBytesMap);

        const remainingSigners = allSigners.filter((s) => s.status !== 'signed');
        const signedCount = allSigners.length - remainingSigners.length;
        const emailResults: EmailSendResult[] = [];

        if (remainingSigners.length === 0) {
          // Final completion
          const { data: fullAudit } = await supabaseAdmin
            .from('envelope_audit_events')
            .select('event_type, actor_email, ip_address, created_at, metadata')
            .eq('envelope_id', envelopeId)
            .order('created_at', { ascending: true });

          const auditWithCompletion: PdfAuditRecord[] = [
            ...(fullAudit || []),
            {
              event_type: 'envelope.completed',
              actor_email: callerEmail,
              ip_address: clientIp,
              created_at: nowIso,
            },
          ];

          await appendCertificateOfCompletion(
            rebuiltDoc,
            {
              id: env.id,
              title: env.title,
              signing_mode: env.signing_mode,
              original_sha256: env.original_sha256,
              created_at: env.created_at,
              sent_at: env.sent_at,
              completed_at: nowIso,
            },
            allSigners,
            auditWithCompletion
          );

          const finalBytes = await rebuiltDoc.save();
          const finalSha = await sha256Hex(finalBytes);
          const finalPath = `envelopes/${envelopeId}/executed.pdf`;

          const { error: upFinalErr } = await supabaseAdmin.storage
            .from(BUCKET)
            .upload(finalPath, finalBytes, { contentType: 'application/pdf', upsert: true });
          if (upFinalErr) throw upFinalErr;

          const { error: upCurrentErr } = await supabaseAdmin.storage
            .from(BUCKET)
            .upload(env.current_file_path, finalBytes, { contentType: 'application/pdf', upsert: true });
          if (upCurrentErr) throw upCurrentErr;

          const { error: envDoneErr } = await supabaseAdmin
            .from('signing_envelopes')
            .update({
              status: 'completed',
              final_file_path: finalPath,
              final_sha256: finalSha,
              completed_at: nowIso,
            })
            .eq('id', envelopeId);
          if (envDoneErr) throw envDoneErr;

          await logAudit(envelopeId, 'envelope.completed', {
            final_sha256: finalSha,
            total_signers: allSigners.length,
          });

          const notifiedSet = new Set<string>();
          for (const s of allSigners) {
            notifiedSet.add(s.email.toLowerCase());
            emailResults.push(
              await sendSigningEmail({
                to: s.email,
                recipientName: s.full_name,
                template: 'completed',
                envelopeId,
                envelopeTitle: env.title,
                signingMode: env.signing_mode,
                signedCount: allSigners.length,
                totalSigners: allSigners.length,
              })
            );
          }

          const gpEmails = await getGpEmails(allSigners);
          for (const gpEmail of gpEmails) {
            if (!notifiedSet.has(gpEmail)) {
              emailResults.push(
                await sendSigningEmail({
                  to: gpEmail,
                  recipientName: 'General Partner',
                  template: 'completed',
                  envelopeId,
                  envelopeTitle: env.title,
                  signingMode: env.signing_mode,
                  signedCount: allSigners.length,
                  totalSigners: allSigners.length,
                })
              );
            }
          }

          return jsonResponse({
            ok: true,
            completed: true,
            signed_count: allSigners.length,
            total_signers: allSigners.length,
            email_results: emailResults,
          });
        }

        // Intermediate signature: save current.pdf
        const currentBytes = await rebuiltDoc.save();
        const { error: upCurrErr } = await supabaseAdmin.storage
          .from(BUCKET)
          .upload(env.current_file_path, currentBytes, { contentType: 'application/pdf', upsert: true });
        if (upCurrErr) throw upCurrErr;

        // Promote next waiting signer if Sequential
        const newlyActivatedEmails = new Set<string>();
        if (env.signing_mode === 'sequential') {
          const nextSigner = remainingSigners.find((s) => s.status === 'waiting');
          if (nextSigner && !remainingSigners.some((s) => s.status === 'pending')) {
            await supabaseAdmin
              .from('envelope_signers')
              .update({ status: 'pending', notified_at: nowIso })
              .eq('id', nextSigner.id);
            newlyActivatedEmails.add(nextSigner.email.toLowerCase());
            emailResults.push(
              await sendSigningEmail({
                to: nextSigner.email,
                recipientName: nextSigner.full_name,
                template: 'your_turn',
                envelopeId,
                envelopeTitle: env.title,
                signingMode: env.signing_mode,
                signedCount,
                totalSigners: allSigners.length,
                signOrder: nextSigner.sign_order,
                customMessage: env.message,
              })
            );
          }
        }

        // Notify GP(s) of progress (unless they just signed or just got a your_turn email)
        const gpEmails = await getGpEmails(allSigners);
        for (const gpEmail of gpEmails) {
          if (gpEmail !== callerEmail && !newlyActivatedEmails.has(gpEmail)) {
            emailResults.push(
              await sendSigningEmail({
                to: gpEmail,
                recipientName: 'General Partner',
                template: 'gp_progress',
                envelopeId,
                envelopeTitle: env.title,
                signingMode: env.signing_mode,
                signedCount,
                totalSigners: allSigners.length,
                actorName: mySigner.full_name,
              })
            );
          }
        }

        return jsonResponse({
          ok: true,
          completed: false,
          signed_count: signedCount,
          total_signers: allSigners.length,
          email_results: emailResults,
        });
      } finally {
        await supabaseAdmin.rpc('release_envelope_lock', {
          p_envelope_id: envelopeId,
          p_token: lockToken,
        });
      }
    }

    if (action === 'decline_envelope') {
      const envelopeId = String(body?.envelope_id || '').trim();
      const reason = String(body?.reason || '').trim();
      if (!envelopeId) return jsonResponse({ error: 'envelope_id is required.' }, 400);
      if (!reason) return jsonResponse({ error: 'Please provide a reason for declining.' }, 400);

      const { data: env } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .single();
      if (!env || env.status !== 'in_progress') {
        return jsonResponse({ error: 'Agreement is not open for declining.' }, 400);
      }

      const { data: signers } = await supabaseAdmin
        .from('envelope_signers')
        .select('*')
        .eq('envelope_id', envelopeId);
      const allSigners: PdfSignerRecord[] = signers || [];
      const mySigner = allSigners.find((s) => s.email.toLowerCase() === callerEmail);
      if (!mySigner || mySigner.status === 'signed') {
        return jsonResponse({ error: 'You cannot decline this agreement.' }, 403);
      }

      const nowIso = new Date().toISOString();
      await supabaseAdmin
        .from('envelope_signers')
        .update({
          status: 'declined',
          declined_at: nowIso,
          decline_reason: reason,
          signer_ip: clientIp,
          signer_user_agent: userAgent,
        })
        .eq('id', mySigner.id);

      await supabaseAdmin
        .from('signing_envelopes')
        .update({ status: 'declined' })
        .eq('id', envelopeId);

      await logAudit(envelopeId, 'signer.declined', {
        signer_id: mySigner.id,
        reason,
      });

      const signedCount = allSigners.filter((s) => s.status === 'signed').length;
      const gpEmails = await getGpEmails(allSigners);
      const emailResults: EmailSendResult[] = [];
      for (const gpEmail of gpEmails) {
        emailResults.push(
          await sendSigningEmail({
            to: gpEmail,
            recipientName: 'General Partner',
            template: 'declined',
            envelopeId,
            envelopeTitle: env.title,
            signingMode: env.signing_mode,
            signedCount,
            totalSigners: allSigners.length,
            actorName: mySigner.full_name,
            reason,
          })
        );
      }

      return jsonResponse({ ok: true, email_results: emailResults });
    }

    if (action === 'remind_signers') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const envelopeId = String(body?.envelope_id || '').trim();
      const targetSignerId = body?.signer_id ? String(body.signer_id) : null;

      const { data: env } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .single();
      if (!env || env.status !== 'in_progress') {
        return jsonResponse({ error: 'Only in-progress agreements can send reminders.' }, 400);
      }

      const { data: signers } = await supabaseAdmin
        .from('envelope_signers')
        .select('*')
        .eq('envelope_id', envelopeId)
        .order('sign_order', { ascending: true });

      const allSigners = signers || [];
      const signedCount = allSigners.filter((s) => s.status === 'signed').length;
      const targets = allSigners.filter((s) =>
        targetSignerId ? s.id === targetSignerId && s.status === 'pending' : s.status === 'pending'
      );

      if (targets.length === 0) {
        return jsonResponse({ error: 'No currently pending signers to remind.' }, 400);
      }

      const emailResults: EmailSendResult[] = [];
      for (const t of targets) {
        emailResults.push(
          await sendSigningEmail({
            to: t.email,
            recipientName: t.full_name,
            template: 'reminder',
            envelopeId,
            envelopeTitle: env.title,
            signingMode: env.signing_mode,
            signedCount,
            totalSigners: allSigners.length,
            signOrder: t.sign_order,
          })
        );
      }

      await logAudit(envelopeId, 'envelope.reminded', {
        recipients: targets.map((t) => t.email),
      });

      return jsonResponse({ ok: true, email_results: emailResults });
    }

    if (action === 'void_envelope') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const envelopeId = String(body?.envelope_id || '').trim();
      const reason = String(body?.reason || 'Voided by administrator').trim();

      const { data: env } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .single();
      if (!env) return jsonResponse({ error: 'Agreement not found.' }, 404);
      if (env.status === 'completed' || env.status === 'voided') {
        return jsonResponse({ error: `Cannot void an agreement that is already ${env.status}.` }, 400);
      }

      const wasSent = env.status === 'in_progress' || env.status === 'declined';
      await supabaseAdmin
        .from('signing_envelopes')
        .update({
          status: 'voided',
          voided_at: new Date().toISOString(),
          void_reason: reason,
        })
        .eq('id', envelopeId);

      await logAudit(envelopeId, 'envelope.voided', { reason });

      const emailResults: EmailSendResult[] = [];
      if (wasSent) {
        const { data: signers } = await supabaseAdmin
          .from('envelope_signers')
          .select('*')
          .eq('envelope_id', envelopeId);
        const allSigners = signers || [];
        const signedCount = allSigners.filter((s) => s.status === 'signed').length;
        for (const s of allSigners) {
          emailResults.push(
            await sendSigningEmail({
              to: s.email,
              recipientName: s.full_name,
              template: 'voided',
              envelopeId,
              envelopeTitle: env.title,
              signingMode: env.signing_mode,
              signedCount,
              totalSigners: allSigners.length,
              reason,
            })
          );
        }
      }

      return jsonResponse({ ok: true, email_results: emailResults });
    }

    if (action === 'update_envelope_status') {
      if (!isAdmin) return jsonResponse({ error: 'Administrator access required.' }, 403);
      const envelopeId = String(body?.envelope_id || '').trim();
      const targetStatus = String(body?.target_status || '').trim();
      const reason = String(body?.reason || '').trim();
      const notifyParties = Boolean(body?.notify_parties);

      if (!envelopeId) return jsonResponse({ error: 'envelope_id is required.' }, 400);
      if (targetStatus !== 'superseded' && targetStatus !== 'voided') {
        return jsonResponse({ error: 'Status transition must be either "superseded" or "voided".' }, 400);
      }
      if (!reason) {
        return jsonResponse({ error: 'A brief reason or reference note is required for audit records.' }, 400);
      }

      const { data: env, error: envErr } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .maybeSingle();
      if (envErr) throw envErr;
      if (!env) return jsonResponse({ error: 'Agreement not found.' }, 404);

      const allowedTransitions: Record<string, string[]> = {
        in_progress: ['voided'],
        declined: ['voided'],
        completed: ['superseded', 'voided'],
      };
      const allowed = allowedTransitions[env.status] || [];
      if (!allowed.includes(targetStatus)) {
        return jsonResponse({
          error: `Cannot transition an agreement from "${env.status}" to "${targetStatus}".`,
        }, 400);
      }

      const nowIso = new Date().toISOString();
      const updatePayload: Record<string, unknown> = {
        status: targetStatus,
        status_reason: reason,
        status_updated_at: nowIso,
      };
      if (targetStatus === 'voided') {
        updatePayload.voided_at = nowIso;
        updatePayload.void_reason = reason;
      }

      const { error: upErr } = await supabaseAdmin
        .from('signing_envelopes')
        .update(updatePayload)
        .eq('id', envelopeId);
      if (upErr) {
        if (
          upErr.code === '42703' ||
          upErr.code === '23514' ||
          String(upErr.message || '').includes('status_reason') ||
          String(upErr.message || '').includes('status_check')
        ) {
          return jsonResponse({
            error: 'Run supabase/migrations/20261231_agreement_lifecycle.sql in Supabase SQL Editor (Database) first.',
          }, 400);
        }
        throw upErr;
      }

      await logAudit(envelopeId, 'envelope.status_changed', {
        from_status: env.status,
        to_status: targetStatus,
        reason,
        notify_parties: notifyParties,
      });

      const emailResults: EmailSendResult[] = [];
      if (notifyParties) {
        const { data: signers } = await supabaseAdmin
          .from('envelope_signers')
          .select('*')
          .eq('envelope_id', envelopeId);
        const allSigners = signers || [];
        const signedCount = allSigners.filter((s) => s.status === 'signed').length;
        for (const s of allSigners) {
          emailResults.push(
            await sendSigningEmail({
              to: s.email,
              recipientName: s.full_name,
              template: targetStatus,
              envelopeId,
              envelopeTitle: env.title,
              signingMode: env.signing_mode,
              signedCount,
              totalSigners: allSigners.length,
              reason,
            })
          );
        }
      }

      return jsonResponse({ ok: true, status: targetStatus, email_results: emailResults });
    }

    if (action === 'get_download_url') {
      const envelopeId = String(body?.envelope_id || '').trim();
      const { data: env } = await supabaseAdmin
        .from('signing_envelopes')
        .select('*')
        .eq('id', envelopeId)
        .maybeSingle();
      if (!env) return jsonResponse({ error: 'Agreement not found.' }, 404);

      const { data: mySigner } = await supabaseAdmin
        .from('envelope_signers')
        .select('id')
        .eq('envelope_id', envelopeId)
        .ilike('email', callerEmail)
        .maybeSingle();

      if (!isAdmin && (!mySigner || env.status === 'draft')) {
        return jsonResponse({ error: 'Access denied.' }, 403);
      }

      const targetPath = env.final_file_path || env.current_file_path;
      const safeFilename =
        env.title.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'agreement';
      const suffix = env.status === 'completed' ? '_Executed.pdf' : '_Current.pdf';

      const { data: urlData, error: urlErr } = await supabaseAdmin.storage
        .from(BUCKET)
        .createSignedUrl(targetPath, 300, { download: safeFilename + suffix });
      if (urlErr) throw urlErr;

      return jsonResponse({ url: urlData.signedUrl, filename: safeFilename + suffix });
    }

    return jsonResponse({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    console.error('signing-api error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Unexpected server error.' },
      500
    );
  }
});
