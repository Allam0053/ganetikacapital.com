/**
 * Ganetika Capital Partners — Deterministic Fee & Roll-Up Engine (Fase 1)
 *
 * Pure zero-dependency UMD module (runs identically in Browser, Node.js, and Deno).
 * Uses BigInt fixed-point arithmetic (12 decimal places) to eliminate IEEE-754 float drift.
 *
 * Locked Ganetika Business Rules:
 *  - Management fee: 0%
 *  - Hurdle rate: 5% flat above HWM per tranche (non-prorated, non-cumulative)
 *  - Performance fee: 25% of gains strictly above hurdle (no catch-up)
 *  - High Water Mark (Opsi A - Last Crystallized HWM): only rises when fee crystallizes
 *  - Unit class: Uniform single unit class across GP and LP
 *  - Roll-up: Full roll-up on 1 Jan at Anchor (Seri Induk) Net NAV
 *  - Tax accrual: Optional CV-level current tax accrued before computing effective NAV & GP fee
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.GanetikaLedgerEngine = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const DEC = 12n;
    const SCALE = 10n ** DEC; // 1_000_000_000_000n
    const ZERO = 0n;
    const ONE = SCALE;
    const MINUS_SIGN = '\u2212'; // true minus sign

    function toFP(value) {
        if (typeof value === 'bigint') return value;
        const s = String(value ?? '0').trim().replace(/,/g, '');
        if (!s || s === '-') return ZERO;
        const neg = s.startsWith('-');
        const abs = neg ? s.slice(1) : s.replace(/^\+/, '');
        if (!/^\d+(\.\d+)?(e[+-]?\d+)?$/i.test(abs)) {
            const n = Number(s);
            if (!Number.isFinite(n)) return ZERO;
            return toFP(n.toFixed(12));
        }
        if (/e/i.test(abs)) {
            return toFP(Number(s).toFixed(12));
        }
        const parts = abs.split('.');
        const intPart = parts[0] || '0';
        const fracRaw = parts[1] || '';
        const fracPadded = (fracRaw + '0'.repeat(13)).slice(0, 13);
        const fracMain = fracPadded.slice(0, 12);
        const roundDigit = Number(fracPadded[12] || '0');
        let fp = BigInt(intPart) * SCALE + BigInt(fracMain);
        if (roundDigit >= 5) fp += 1n;
        return neg ? -fp : fp;
    }

    function toNum(fp) {
        if (typeof fp !== 'bigint') return Number(fp || 0);
        return Number(fp) / Number(SCALE);
    }

    function mulFP(a, b) {
        const prod = a * b;
        const neg = prod < ZERO;
        const abs = neg ? -prod : prod;
        const q = (abs + SCALE / 2n) / SCALE;
        return neg ? -q : q;
    }

    function divFP(a, b) {
        if (b === ZERO) return ZERO;
        const num = a * SCALE;
        const neg = (num < ZERO) !== (b < ZERO);
        const absN = num < ZERO ? -num : num;
        const absD = b < ZERO ? -b : b;
        const q = (absN + absD / 2n) / absD;
        return neg ? -q : q;
    }

    function maxFP(a, b) {
        return a >= b ? a : b;
    }

    function absFP(a) {
        return a < ZERO ? -a : a;
    }

    // Indonesian formatting (half-up rounding)
    function fmtId(val, decimals, signed) {
        const d = decimals == null ? 0 : decimals;
        const num = typeof val === 'bigint' ? toNum(val) : Number(val || 0);
        const sign = num < -1e-12 ? MINUS_SIGN : (signed && num > 1e-12 ? '+' : '');
        const factor = Math.pow(10, d);
        const rounded = Math.floor(Math.abs(num) * factor + 0.5 + 1e-12) / factor;
        const fixed = rounded.toFixed(d);
        const parts = fixed.split('.');
        const intFmt = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        return d > 0 ? sign + intFmt + ',' + parts[1] : sign + intFmt;
    }

    function fmtRp(val, decimals, signed) {
        const num = typeof val === 'bigint' ? toNum(val) : Number(val || 0);
        const sign = num < -0.5 && (decimals == null || decimals === 0)
            ? MINUS_SIGN
            : (num < -1e-9 ? MINUS_SIGN : (signed && num > 1e-9 ? '+' : ''));
        return sign + 'Rp ' + fmtId(Math.abs(num), decimals == null ? 0 : decimals, false);
    }

    function fmtRpJt(val, signed) {
        const num = typeof val === 'bigint' ? toNum(val) : Number(val || 0);
        const sign = num < -1e-6 ? MINUS_SIGN : (signed && num > 1e-6 ? '+' : '');
        return sign + 'Rp ' + fmtId(Math.abs(num) / 1e6, 1, false) + ' jt';
    }

    function fmtPct(val, decimals, signed) {
        return fmtId(val, decimals == null ? 1 : decimals, signed) + '%';
    }

    // Built-in Illustrative Presets (NO real partner capital data)
    const PRESETS = {
        arif_2026: {
            id: 'arif_2026',
            label: 'Ilustrasi 1 LP · 4 Tranche',
            description: 'Ilustrasi satu LP dengan empat tranche setoran bertahap sepanjang tahun (tanpa modal awal GP).',
            gpName: 'GP',
            hurdleRatePct: 5,
            feeRatePct: 25,
            closingGrossNav: 1400,
            taxAccrualIdr: 0,
            yearlyNavs: [1200, 1350, 1500],
            tranches: [
                { id: 't1', label: 'Seri Induk', partner: 'Arif', role: 'LP', date: '2026-01-01', amountIdr: 100000000, entryNav: 1000 },
                { id: 't2', label: 'Seri 2026-A', partner: 'Arif', role: 'LP', date: '2026-04-01', amountIdr: 50000000, entryNav: 1100 },
                { id: 't3', label: 'Seri 2026-B', partner: 'Arif', role: 'LP', date: '2026-07-01', amountIdr: 50000000, entryNav: 1250 },
                { id: 't4', label: 'Seri 2026-C', partner: 'Arif', role: 'LP', date: '2026-10-01', amountIdr: 25000000, entryNav: 1450 },
            ],
        },
        multi_partner_demo: {
            id: 'multi_partner_demo',
            label: 'Multi-Partner · GP + 4 LP',
            description: 'Simulasi satu uniform unit class berisi co-investment GP bersama empat LP dengan tanggal masuk berbeda.',
            gpName: 'GP (Simulasi)',
            hurdleRatePct: 5,
            feeRatePct: 25,
            closingGrossNav: 1150,
            taxAccrualIdr: 0,
            yearlyNavs: [1050, 1180, 1320],
            tranches: [
                { id: 'm1', label: 'Seri Induk', partner: 'GP (Simulasi)', role: 'GP', date: '2026-01-01', amountIdr: 40000000, entryNav: 1000 },
                { id: 'm2', label: 'Seri Induk', partner: 'LP Alpha', role: 'LP', date: '2026-01-01', amountIdr: 60000000, entryNav: 1000 },
                { id: 'm3', label: 'Seri Induk', partner: 'LP Beta', role: 'LP', date: '2026-01-01', amountIdr: 50000000, entryNav: 1000 },
                { id: 'm4', label: 'Seri Induk', partner: 'LP Gamma', role: 'LP', date: '2026-01-01', amountIdr: 80000000, entryNav: 1000 },
                { id: 'm5', label: 'Seri Induk', partner: 'LP Delta', role: 'LP', date: '2026-01-01', amountIdr: 30000000, entryNav: 1000 },
                { id: 'm6', label: 'Seri 2026-A', partner: 'GP (Simulasi)', role: 'GP', date: '2026-04-01', amountIdr: 20000000, entryNav: 920 },
                { id: 'm7', label: 'Seri 2026-B', partner: 'LP Gamma', role: 'LP', date: '2026-07-01', amountIdr: 25000000, entryNav: 1080 },
                { id: 'm8', label: 'Seri 2026-B', partner: 'LP Delta', role: 'LP', date: '2026-07-01', amountIdr: 25000000, entryNav: 1080 },
                { id: 'm9', label: 'Seri 2026-C', partner: 'LP Gamma', role: 'LP', date: '2026-11-01', amountIdr: 20000000, entryNav: 1120 },
            ],
        },
        downside_protection: {
            id: 'downside_protection',
            label: 'Uji Koreksi · Proteksi HWM',
            description: 'Skenario drawdown di bawah hurdle diikuti pemulihan bertahap, memperlihatkan performance fee Rp 0 dan proteksi Opsi A HWM.',
            gpName: 'GP (Co-Invest)',
            hurdleRatePct: 5,
            feeRatePct: 25,
            closingGrossNav: 920,
            taxAccrualIdr: 0,
            yearlyNavs: [1020, 1140, 1320],
            tranches: [
                { id: 'd1', label: 'Seri Induk', partner: 'GP (Co-Invest)', role: 'GP', date: '2026-01-01', amountIdr: 50000000, entryNav: 1000 },
                { id: 'd2', label: 'Seri Induk', partner: 'LP Nusantara', role: 'LP', date: '2026-01-01', amountIdr: 150000000, entryNav: 1000 },
                { id: 'd3', label: 'Seri 2026-A', partner: 'LP Nusantara', role: 'LP', date: '2026-06-01', amountIdr: 50000000, entryNav: 960 },
            ],
        },
    };

    /**
     * Compute full Year-End Crystallization & Full Roll-Up under locked Ganetika rules.
     */
    function computeYearEnd(input) {
        const rawTranches = (input.tranches || []).filter(function (t) {
            return Number(t.amountIdr) > 0 && Number(t.entryNav) > 0;
        });
        const hurdleRateFP = divFP(toFP(input.hurdleRatePct == null ? 5 : input.hurdleRatePct), toFP(100));
        const feeRateFP = divFP(toFP(input.feeRatePct == null ? 25 : input.feeRatePct), toFP(100));
        const closingGrossNavFP = maxFP(ZERO, toFP(input.closingGrossNav == null ? 1000 : input.closingGrossNav));
        const taxAccrualFP = maxFP(ZERO, toFP(input.taxAccrualIdr == null ? 0 : input.taxAccrualIdr));
        const gpName = input.gpName || 'GP';

        if (rawTranches.length === 0) {
            return {
                empty: true,
                tranches: [],
                partners: [],
                totals: {},
                anchor: {},
                checks: [],
                allChecksPassed: false,
            };
        }

        // Pre-compute units and total pre-tax gross assets
        let totalContributedFP = ZERO;
        let totalUnitsFP = ZERO;
        const sortedByDate = rawTranches.slice().sort(function (a, b) {
            return String(a.date || '').localeCompare(String(b.date || ''));
        });
        const anchorEntryNavFP = toFP(input.anchorEntryNav != null ? input.anchorEntryNav : sortedByDate[0].entryNav);

        const staged = rawTranches.map(function (t) {
            const amountFP = toFP(t.amountIdr);
            const entryNavFP = toFP(t.entryNav);
            const unitsFP = divFP(amountFP, entryNavFP);
            totalContributedFP += amountFP;
            totalUnitsFP += unitsFP;
            return {
                id: t.id,
                label: t.label || 'Seri',
                partner: t.partner || 'LP',
                role: t.role === 'GP' ? 'GP' : 'LP',
                date: t.date || '2026-01-01',
                amountFP: amountFP,
                entryNavFP: entryNavFP,
                unitsFP: unitsFP,
            };
        });

        const preTaxAssetsFP = mulFP(totalUnitsFP, closingGrossNavFP);
        const clampedTaxFP = taxAccrualFP > preTaxAssetsFP ? preTaxAssetsFP : taxAccrualFP;
        const afterTaxAssetsFP = preTaxAssetsFP - clampedTaxFP;
        const effectiveNavFP = totalUnitsFP > ZERO ? divFP(afterTaxAssetsFP, totalUnitsFP) : ZERO;

        // Per-tranche crystallization against effectiveNavFP (after CV tax accrual)
        let totalFeePoolFP = ZERO;
        let totalLpFeeFP = ZERO;
        let totalGpSelfFeeFP = ZERO;
        let totalNetValuePostFeeFP = ZERO;

        const trancheResults = staged.map(function (t) {
            const hwmFP = t.entryNavFP;
            const hurdleFP = mulFP(hwmFP, ONE + hurdleRateFP);
            const grossValFP = mulFP(t.unitsFP, effectiveNavFP);
            const preTaxGrossValFP = mulFP(t.unitsFP, closingGrossNavFP);
            const excessFP = maxFP(ZERO, effectiveNavFP - hurdleFP);
            const feePerUnitFP = mulFP(excessFP, feeRateFP);
            const netNavPerUnitFP = effectiveNavFP - feePerUnitFP;
            const feeDeductedFP = mulFP(t.unitsFP, feePerUnitFP);
            const netValFP = grossValFP - feeDeductedFP;

            totalFeePoolFP += feeDeductedFP;
            if (t.role === 'GP') {
                totalGpSelfFeeFP += feeDeductedFP;
            } else {
                totalLpFeeFP += feeDeductedFP;
            }
            totalNetValuePostFeeFP += netValFP;

            return {
                id: t.id,
                label: t.label,
                partner: t.partner,
                role: t.role,
                date: t.date,
                amountIdr: toNum(t.amountFP),
                entryNav: toNum(t.entryNavFP),
                hwmNav: toNum(hwmFP),
                hurdleNav: toNum(hurdleFP),
                units: toNum(t.unitsFP),
                preTaxGrossValue: toNum(preTaxGrossValFP),
                grossValue: toNum(grossValFP),
                excessPerUnit: toNum(excessFP),
                feePerUnit: toNum(feePerUnitFP),
                netNavPerUnit: toNum(netNavPerUnitFP),
                feeDeducted: toNum(feeDeductedFP),
                netValue: toNum(netValFP),
                clearedHurdle: excessFP > ZERO,
                pnlIdr: toNum(netValFP - t.amountFP),
                grossReturnPct: t.amountFP > ZERO ? toNum(mulFP(divFP(grossValFP - t.amountFP, t.amountFP), toFP(100))) : 0,
                netReturnPct: t.amountFP > ZERO ? toNum(mulFP(divFP(netValFP - t.amountFP, t.amountFP), toFP(100))) : 0,
            };
        });

        // Anchor Series (Seri Induk) Net NAV — roll-up price
        const anchorHurdleFP = mulFP(anchorEntryNavFP, ONE + hurdleRateFP);
        const anchorExcessFP = maxFP(ZERO, effectiveNavFP - anchorHurdleFP);
        const anchorFeePerUnitFP = mulFP(anchorExcessFP, feeRateFP);
        const anchorNetNavFP = effectiveNavFP - anchorFeePerUnitFP;
        const anchorCrystallized = anchorExcessFP > ZERO;

        // Opsi A (Last Crystallized HWM): HWM only rises when fee actually crystallizes above hurdle
        const nextHwmFP = anchorCrystallized ? anchorNetNavFP : anchorEntryNavFP;
        const nextHurdleFP = mulFP(nextHwmFP, ONE + hurdleRateFP);

        // Partner aggregation & Full Roll-Up
        const partnerMap = new Map();
        staged.forEach(function (t, idx) {
            const tr = trancheResults[idx];
            const key = t.partner + '||' + t.role;
            if (!partnerMap.has(key)) {
                partnerMap.set(key, {
                    partner: t.partner,
                    role: t.role,
                    contributedFP: ZERO,
                    preUnitsFP: ZERO,
                    grossValueFP: ZERO,
                    feeDeductedFP: ZERO,
                    netCapitalFP: ZERO,
                });
            }
            const agg = partnerMap.get(key);
            agg.contributedFP += t.amountFP;
            agg.preUnitsFP += t.unitsFP;
            agg.grossValueFP += toFP(tr.grossValue);
            agg.feeDeductedFP += toFP(tr.feeDeducted);
            agg.netCapitalFP += toFP(tr.netValue);
        });

        // Ensure GP receives the fee pool even if GP had 0 initial capital (Arif 2026 case)
        let hasGpRow = false;
        partnerMap.forEach(function (agg) {
            if (agg.role === 'GP') hasGpRow = true;
        });
        if (!hasGpRow && totalFeePoolFP > ZERO) {
            partnerMap.set(gpName + '||GP', {
                partner: gpName,
                role: 'GP',
                contributedFP: ZERO,
                preUnitsFP: ZERO,
                grossValueFP: ZERO,
                feeDeductedFP: ZERO,
                netCapitalFP: ZERO,
            });
        }

        // First GP row receives the entire fee pool (for single-GP partnership structure)
        let gpCreditedOnce = false;
        let totalPostRollUpFP = ZERO;
        let totalNewUnitsFP = ZERO;
        let gpCreditedPoolFP = ZERO;
        let gpFeeDeductedCheckFP = ZERO;

        const partnersRaw = [];
        partnerMap.forEach(function (agg) {
            let creditedFP = ZERO;
            if (agg.role === 'GP' && !gpCreditedOnce) {
                creditedFP = totalFeePoolFP;
                gpCreditedOnce = true;
                gpCreditedPoolFP += creditedFP;
            }
            if (agg.role === 'GP') gpFeeDeductedCheckFP += agg.feeDeductedFP;

            const postValueFP = agg.netCapitalFP + creditedFP;
            const newUnitsFP = anchorNetNavFP > ZERO ? divFP(postValueFP, anchorNetNavFP) : ZERO;
            totalPostRollUpFP += postValueFP;
            totalNewUnitsFP += newUnitsFP;

            partnersRaw.push({
                partner: agg.partner,
                role: agg.role,
                contributedFP: agg.contributedFP,
                preUnitsFP: agg.preUnitsFP,
                grossValueFP: agg.grossValueFP,
                feeDeductedFP: agg.feeDeductedFP,
                netCapitalFP: agg.netCapitalFP,
                creditedFP: creditedFP,
                postValueFP: postValueFP,
                newUnitsFP: newUnitsFP,
            });
        });

        let sumOwnPctFP = ZERO;
        const partners = partnersRaw.map(function (p) {
            const ownPctFP = totalNewUnitsFP > ZERO ? mulFP(divFP(p.newUnitsFP, totalNewUnitsFP), toFP(100)) : ZERO;
            sumOwnPctFP += ownPctFP;
            const postRetPct = p.contributedFP > ZERO
                ? toNum(mulFP(divFP(p.postValueFP - p.contributedFP, p.contributedFP), toFP(100)))
                : null;
            return {
                partner: p.partner,
                role: p.role,
                contributed: toNum(p.contributedFP),
                preUnits: toNum(p.preUnitsFP),
                grossValue: toNum(p.grossValueFP),
                feeDeducted: toNum(p.feeDeductedFP),
                netCapital: toNum(p.netCapitalFP),
                gpFeeCredited: toNum(p.creditedFP),
                postRollUpValue: toNum(p.postValueFP),
                newUniformUnits: toNum(p.newUnitsFP),
                unitDelta: toNum(p.newUnitsFP - p.preUnitsFP),
                ownershipPct: toNum(ownPctFP),
                postReturnPct: postRetPct,
            };
        });

        // Totals for LP-only bridge and GP co-investment vs fee attribution
        let lpContributedFP = ZERO;
        let lpGrossFP = ZERO;
        let lpNetFP = ZERO;
        let lpUnitsFP = ZERO;
        let gpContributedFP = ZERO;
        let gpGrossFP = ZERO;
        let gpNewUnitsFP = ZERO;
        partnersRaw.forEach(function (p) {
            if (p.role === 'LP') {
                lpContributedFP += p.contributedFP;
                lpGrossFP += p.grossValueFP;
                lpNetFP += p.netCapitalFP;
                lpUnitsFP += p.newUnitsFP;
            } else {
                gpContributedFP += p.contributedFP;
                gpGrossFP += p.grossValueFP;
                gpNewUnitsFP += p.newUnitsFP;
            }
        });

        // 4 Hard Accounting Control Checks
        const diff1 = totalPostRollUpFP - afterTaxAssetsFP;
        const diff2 = mulFP(totalNewUnitsFP, anchorNetNavFP) - afterTaxAssetsFP;
        const diff3 = (gpCreditedPoolFP - gpFeeDeductedCheckFP) - totalLpFeeFP;
        const diff4 = totalNewUnitsFP > ZERO ? sumOwnPctFP - toFP(100) : ZERO;

        const tolRp = toFP(1); // Rp 1 tolerance for sub-rupiah rounding
        const tolPct = toFP(0.001);

        const checks = [
            {
                id: 'value_conservation',
                label: 'Nilai post-roll-up = Total aset nett',
                diff: toNum(diff1),
                pass: absFP(diff1) <= tolRp,
                unit: 'Rp',
            },
            {
                id: 'uniform_units',
                label: 'Total unit baru × Anchor Nett NAV = Aset nett',
                diff: toNum(diff2),
                pass: absFP(diff2) <= tolRp,
                unit: 'Rp',
            },
            {
                id: 'gp_net_fee',
                label: 'Nett fee GP = Total performance fee LP',
                diff: toNum(diff3),
                pass: absFP(diff3) <= tolRp,
                unit: 'Rp',
            },
            {
                id: 'ownership_100',
                label: 'Total porsi kepemilikan baru = 100,00%',
                diff: toNum(diff4),
                pass: absFP(diff4) <= tolPct,
                unit: '%',
            },
        ];

        const lpGrossRetPct = lpContributedFP > ZERO ? toNum(mulFP(divFP(lpGrossFP - lpContributedFP, lpContributedFP), toFP(100))) : 0;
        const lpNetRetPct = lpContributedFP > ZERO ? toNum(mulFP(divFP(lpNetFP - lpContributedFP, lpContributedFP), toFP(100))) : 0;
        const lpFeePctOfGross = lpGrossFP > ZERO ? toNum(mulFP(divFP(totalLpFeeFP, lpGrossFP), toFP(100))) : 0;
        const lpSharePct = afterTaxAssetsFP > ZERO ? toNum(mulFP(divFP(lpNetFP, afterTaxAssetsFP), toFP(100))) : 0;
        const gpSharePct = afterTaxAssetsFP > ZERO ? toNum(mulFP(divFP(afterTaxAssetsFP - lpNetFP, afterTaxAssetsFP), toFP(100))) : 0;
        const gpCapitalSharePct = afterTaxAssetsFP > ZERO ? toNum(mulFP(divFP(gpGrossFP, afterTaxAssetsFP), toFP(100))) : 0;
        const gpFeeSharePct = afterTaxAssetsFP > ZERO ? toNum(mulFP(divFP(totalLpFeeFP, afterTaxAssetsFP), toFP(100))) : 0;

        return {
            empty: false,
            params: {
                hurdleRatePct: toNum(mulFP(hurdleRateFP, toFP(100))),
                feeRatePct: toNum(mulFP(feeRateFP, toFP(100))),
                closingGrossNav: toNum(closingGrossNavFP),
                taxAccrualIdr: toNum(clampedTaxFP),
                effectiveNavPerUnit: toNum(effectiveNavFP),
            },
            tranches: trancheResults,
            partners: partners,
            totals: {
                contributed: toNum(totalContributedFP),
                preUnits: toNum(totalUnitsFP),
                preTaxAssets: toNum(preTaxAssetsFP),
                taxAccrual: toNum(clampedTaxFP),
                afterTaxAssets: toNum(afterTaxAssetsFP),
                feePoolTotal: toNum(totalFeePoolFP),
                lpFeeTotal: toNum(totalLpFeeFP),
                gpSelfFeeTotal: toNum(totalGpSelfFeeFP),
                netValuePostFee: toNum(totalNetValuePostFeeFP),
                postRollUpTotal: toNum(totalPostRollUpFP),
                totalNewUnits: toNum(totalNewUnitsFP),
                lpContributed: toNum(lpContributedFP),
                lpGrossValue: toNum(lpGrossFP),
                lpNetValue: toNum(lpNetFP),
                gpContributed: toNum(gpContributedFP),
                gpGrossValue: toNum(gpGrossFP),
                lpGrossReturnPct: lpGrossRetPct,
                lpNetReturnPct: lpNetRetPct,
                lpFeePctOfGross: lpFeePctOfGross,
                lpSharePct: lpSharePct,
                gpSharePct: gpSharePct,
                gpCapitalSharePct: gpCapitalSharePct,
                gpFeeSharePct: gpFeeSharePct,
                lpNewUnits: toNum(lpUnitsFP),
                gpNewUnits: toNum(gpNewUnitsFP),
            },
            anchor: {
                entryNav: toNum(anchorEntryNavFP),
                hurdleNav: toNum(anchorHurdleFP),
                excessPerUnit: toNum(anchorExcessFP),
                feePerUnit: toNum(anchorFeePerUnitFP),
                netNav: toNum(anchorNetNavFP),
                crystallized: anchorCrystallized,
                nextHwm: toNum(nextHwmFP),
                nextHurdle: toNum(nextHurdleFP),
            },
            checks: checks,
            allChecksPassed: checks.every(function (c) { return c.pass; }),
        };
    }

    /**
     * Multi-year simulation strictly enforcing Opsi A (Last Crystallized HWM).
     * HWM never drops when NAV weakens and only resets upward after fee crystallizes above hurdle.
     */
    function runMultiYearScenario(input) {
        let currentNavFP = maxFP(ZERO, toFP(input.startNav));
        let activeHwmFP = maxFP(ZERO, toFP(input.startHwm));
        const hurdleRateFP = divFP(toFP(input.hurdleRatePct == null ? 5 : input.hurdleRatePct), toFP(100));
        const feeRateFP = divFP(toFP(input.feeRatePct == null ? 25 : input.feeRatePct), toFP(100));
        let lpUnitsFP = maxFP(ZERO, toFP(input.lpUnits));
        let gpUnitsFP = maxFP(ZERO, toFP(input.gpUnits));
        const startYear = input.startYear == null ? 2027 : Number(input.startYear);
        const yearlyNavs = input.yearlyNavs || [];

        const years = [];
        for (let i = 0; i < yearlyNavs.length; i++) {
            const yr = startYear + i;
            const prevNavFP = currentNavFP;
            const grossNavFP = maxFP(ZERO, toFP(yearlyNavs[i]));
            const activeHurdleFP = mulFP(activeHwmFP, ONE + hurdleRateFP);
            const excessFP = maxFP(ZERO, grossNavFP - activeHurdleFP);
            const crystallized = excessFP > ZERO;
            const feePerUnitFP = mulFP(excessFP, feeRateFP);
            const netNavFP = grossNavFP - feePerUnitFP;

            // Uniform class: LP and GP units pay the same fee/unit; total fee returns to GP as new units
            const lpFeeFP = mulFP(lpUnitsFP, feePerUnitFP);
            const gpSelfFeeFP = mulFP(gpUnitsFP, feePerUnitFP);
            const totalFeeFP = lpFeeFP + gpSelfFeeFP;

            const lpValFP = mulFP(lpUnitsFP, netNavFP);
            const gpValFP = mulFP(gpUnitsFP, netNavFP) + totalFeeFP;
            const newGpUnitsFP = netNavFP > ZERO ? divFP(gpValFP, netNavFP) : gpUnitsFP;
            const navChangePct = prevNavFP > ZERO
                ? toNum(mulFP(divFP(netNavFP - prevNavFP, prevNavFP), toFP(100)))
                : 0;

            const hwmBefore = toNum(activeHwmFP);
            const hurdleBefore = toNum(activeHurdleFP);

            // Opsi A: HWM ONLY updates when fee truly crystallizes above hurdle
            if (crystallized) {
                activeHwmFP = netNavFP;
            }
            const nextHurdleFP = mulFP(activeHwmFP, ONE + hurdleRateFP);

            years.push({
                year: yr,
                openingNav: toNum(prevNavFP),
                closingGrossNav: toNum(grossNavFP),
                activeHwm: hwmBefore,
                activeHurdle: hurdleBefore,
                excessPerUnit: toNum(excessFP),
                feePerUnit: toNum(feePerUnitFP),
                closingNetNav: toNum(netNavFP),
                navChangePct: navChangePct,
                crystallized: crystallized,
                lpFeePaid: toNum(lpFeeFP),
                lpValue: toNum(lpValFP),
                gpValue: toNum(gpValFP),
                gpUnitsAfter: toNum(newGpUnitsFP),
                nextHwm: toNum(activeHwmFP),
                nextHurdle: toNum(nextHurdleFP),
            });

            currentNavFP = netNavFP;
            gpUnitsFP = newGpUnitsFP;
        }

        return {
            startNav: toNum(toFP(input.startNav)),
            startHwm: toNum(toFP(input.startHwm)),
            startHurdle: toNum(mulFP(toFP(input.startHwm), ONE + hurdleRateFP)),
            years: years,
        };
    }

    return {
        PRESETS: PRESETS,
        computeYearEnd: computeYearEnd,
        runMultiYearScenario: runMultiYearScenario,
        fmtId: fmtId,
        fmtRp: fmtRp,
        fmtRpJt: fmtRpJt,
        fmtPct: fmtPct,
        MINUS_SIGN: MINUS_SIGN,
    };
});
