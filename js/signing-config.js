(function () {
    const SUPABASE_URL = 'https://whgsolhymmnraavyqvii.supabase.co';
    const SUPABASE_ANON_KEY = 'sb_publishable_ZwPIGbPy_QVm5t31E-pC2A_qQh4EEnB';
    const GOOGLE_CLIENT_ID = '181197815134-l2q43soslschfoac84gf5f8mludv4oju.apps.googleusercontent.com';

    const SIGNER_COLORS = [
        '#0E233D', // Navy Deep (GP default)
        '#C4984F', // Gold
        '#0D9488', // Teal
        '#DC2626', // Crimson
        '#7C3AED', // Violet
        '#EA580C', // Burnt Orange
        '#2563EB', // Royal Blue
        '#DB2777'  // Rose / Magenta
    ];

    function escapeHtml(value) {
        const map = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        };
        return String(value ?? '').replace(/[&<>"']/g, function (m) {
            return map[m];
        });
    }

    function formatShortDate(iso) {
        if (!iso) return '-';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '-';
        return d.toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
    }

    function formatDateTime(iso) {
        if (!iso) return '-';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '-';
        return d.toLocaleString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    async function callSigningApi(supabaseClient, action, payload) {
        if (!supabaseClient) {
            throw new Error('Authentication client is not initialized.');
        }
        const { data: sessionData, error: sessionErr } = await supabaseClient.auth.getSession();
        if (sessionErr || !sessionData || !sessionData.session || !sessionData.session.access_token) {
            throw new Error('You are not signed in. Please sign in and try again.');
        }

        const response = await fetch(SUPABASE_URL + '/functions/v1/signing-api', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'apikey': SUPABASE_ANON_KEY,
                'Authorization': 'Bearer ' + sessionData.session.access_token
            },
            body: JSON.stringify(Object.assign({ action: action }, payload || {}))
        });

        let data = null;
        try {
            data = await response.json();
        } catch (_e) {
            data = null;
        }

        if (!response.ok) {
            const msg = (data && data.error) ? data.error : ('Request failed (' + response.status + ')');
            throw new Error(msg);
        }

        return data;
    }

    function renderStatusBadge(status, labelOverride) {
        const styles = {
            completed: 'background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;',
            signed: 'background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;',
            superseded: 'background:#F3F0E8;color:#6B5322;border:1px solid #D9C8A9;',
            in_progress: 'background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;',
            pending: 'background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;',
            waiting: 'background:#F1F5F9;color:#475569;border:1px solid #CBD5E1;',
            draft: 'background:#F3F4F6;color:#4B5563;border:1px solid #D1D5DB;',
            voided: 'background:#F3F4F6;color:#6B7280;border:1px solid #D1D5DB;',
            declined: 'background:#FEF2F2;color:#991B1B;border:1px solid #FECACA;'
        };
        const defaultLabels = {
            completed: 'Fully Executed',
            signed: 'Signed',
            superseded: 'Superseded',
            in_progress: 'In Progress',
            pending: 'Action Required',
            waiting: 'Waiting Turn',
            draft: 'Draft',
            voided: 'Voided',
            declined: 'Declined'
        };
        const style = styles[status] || styles.draft;
        const label = labelOverride || defaultLabels[status] || status;
        return '<span style="display:inline-flex;align-items:center;padding:3px 10px;border-radius:9999px;font-size:11px;font-weight:600;white-space:nowrap;' + style + '">' + escapeHtml(label) + '</span>';
    }

    function getSigningUrl(envelopeId) {
        return window.location.origin + '/portal/sign/?id=' + encodeURIComponent(envelopeId);
    }

    async function copySigningLink(envelopeId) {
        const url = getSigningUrl(envelopeId);
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(url);
            return url;
        }
        const input = document.createElement('input');
        input.value = url;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        return url;
    }

    window.GanetikaSigning = {
        SUPABASE_URL: SUPABASE_URL,
        SUPABASE_ANON_KEY: SUPABASE_ANON_KEY,
        GOOGLE_CLIENT_ID: GOOGLE_CLIENT_ID,
        SIGNER_COLORS: SIGNER_COLORS,
        escapeHtml: escapeHtml,
        formatShortDate: formatShortDate,
        formatDateTime: formatDateTime,
        callSigningApi: callSigningApi,
        renderStatusBadge: renderStatusBadge,
        getSigningUrl: getSigningUrl,
        copySigningLink: copySigningLink
    };
})();
