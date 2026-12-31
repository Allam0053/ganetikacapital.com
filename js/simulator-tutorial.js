/**
 * Ganetika Capital Partners — LP Onboarding Tutorial & Partnership Glossary
 *
 * Pure zero-dependency browser module.
 * - First-visit welcome modal (Bahasa Indonesia)
 * - 6-step interactive spotlight tour with fixed viewport SVG/4-panel cutout
 *   (safe over sticky sidebars, tables, and mobile viewports)
 * - Searchable & filterable Partnership Glossary slide-over drawer
 *
 * Terminology policy:
 * - Always use "nett" and "gross" (never "bersih", "neto", or "bruto").
 * - Keep standard investment terms in English woven naturally into Bahasa Indonesia.
 */
(function (root) {
    'use strict';

    const STORAGE_KEY = 'ganetika_sim_lp_onboarding_v1';

    const GLOSSARY_CATEGORIES = [
        'Semua',
        'Fee & Return',
        'Unit & Roll-Up',
        'Proteksi HWM',
        'Struktur & Pajak',
    ];

    const GLOSSARY_TERMS = [
        {
            id: 'nav',
            title: 'NAV (Net Asset Value) / Unit',
            category: 'Unit & Roll-Up',
            badge: 'Valuasi',
            definition: 'Harga wajar satu unit penyertaan di dalam partnership pada tanggal penilaian tertentu, dihitung dari total aset nett dibagi jumlah unit beredar. NAV bulanan diterbitkan gross (dan sudah nett of foreign WHT untuk dividen asing yang terpotong di broker), sedangkan Performance Fee hanya dikristalisasi sekali setahun pada 31 Desember.',
            example: 'Formula: NAV / Unit = Total Aset Nett Partnership ÷ Total Unit Beredar. Misalnya aset Rp 225 jt dengan 225.000 unit menghasilkan NAV Rp 1.000/unit.',
        },
        {
            id: 'gross-vs-nett',
            title: 'Gross vs Nett',
            category: 'Fee & Return',
            badge: 'Terminologi Kunci',
            definition: 'Gross merujuk pada nilai atau return portofolio sebelum dikurangi Performance Fee GP. Nett adalah nilai atau return yang benar-benar menjadi hak LP setelah dikurangi Performance Fee GP (dan setelah Tax Accrual CV bila berlaku).',
            example: 'Contoh: Jika Gross NAV naik menjadi Rp 1.400 (+40,0% Return Gross) dari modal Rp 1.000, dan Performance Fee adalah Rp 87,50/unit, maka Nett NAV LP menjadi Rp 1.312,50 (+31,3% Return Nett).',
        },
        {
            id: 'management-fee',
            title: '0% Management Fee',
            category: 'Fee & Return',
            badge: 'Struktur 0/5/25',
            definition: 'Partnership tidak membebankan biaya pengelolaan tahunan tetap atas modal kelolaan (AUM). GP hanya memperoleh kompensasi ketika kinerja investasi melampaui batas Hurdle Rate yang disepakati.',
            example: 'Prinsip: Jika dalam satu tahun kinerja portofolio datar atau mengalami Drawdown, total fee yang dibayar LP adalah Rp 0.',
        },
        {
            id: 'hurdle-rate',
            title: '5% Hurdle Rate',
            category: 'Fee & Return',
            badge: 'Flat · Non-Prorata',
            definition: 'Target batas minimum kenaikan di atas High Water Mark (HWM) yang harus dilewati sebelum Performance Fee boleh dihitung. Pada Ganetika Capital Partners, 5% pertama menjadi 100% hak LP. Hurdle bersifat flat, non-prorata, dan non-kumulatif per tahun buku.',
            example: 'Formula: Hurdle NAV = HWM × 1,05. Untuk tranche dengan HWM Rp 1.000, Hurdle-nya adalah Rp 1.050/unit. Kenaikan dari Rp 1.000 ke Rp 1.050 bebas Performance Fee.',
        },
        {
            id: 'performance-fee',
            title: '25% Performance Fee (No Catch-Up)',
            category: 'Fee & Return',
            badge: 'Excess Return',
            definition: 'Bagi hasil sebesar 25% yang dihitung hanya atas Excess Return—yaitu selisih NAV di atas batas Hurdle Rate. Tanpa mekanisme catch-up, sehingga GP tidak pernah mengambil bagian dari 5% return pertama milik LP. Performance Fee dibayar dalam bentuk unit (bukan uang tunai) dan tetap berada di dalam dana pada kelas unit yang sama dengan LP, sehingga jika NAV turun tahun berikutnya, nilai fee GP ikut turun bersama LP.',
            example: 'Formula: Fee / Unit = MAX(0, Effective NAV − Hurdle NAV) × 25%. Jika Effective NAV Rp 1.400 dan Hurdle Rp 1.050, maka Excess = Rp 350 dan Fee = Rp 87,50/unit.',
        },
        {
            id: 'hwm',
            title: 'High Water Mark (HWM) & Opsi A',
            category: 'Proteksi HWM',
            badge: 'Last Crystallized HWM',
            definition: 'Patokan NAV tertinggi sebelumnya yang menjadi dasar perhitungan Hurdle Rate baru. Dengan Opsi A (Last Crystallized HWM), HWM tidak pernah turun ketika pasar mengalami Drawdown dan hanya naik ke Nett NAV baru setelah Performance Fee benar-benar terkristalisasi di atas hurdle.',
            example: 'Ilustrasi: Jika HWM aktif Rp 1.312,50 lalu pasar turun ke Rp 1.100, HWM tetap Rp 1.312,50. Tahun berikutnya NAV harus menembus Hurdle Rp 1.378,13 dulu sebelum fee kembali berlaku.',
        },
        {
            id: 'crystallization',
            title: 'Crystallization (Kristalisasi Fee)',
            category: 'Proteksi HWM',
            badge: 'Akhir Tahun',
            definition: 'Proses penguncian dan realisasi Performance Fee yang dilakukan sekali setahun pada akhir tahun buku (31 Desember) jika Effective NAV melewati Hurdle Rate. Saat Crystallization terjadi, penerbitan unit GP bukan penarikan tunai melainkan realokasi kepemilikan antar-sekutu (netral pajak CV) pada proses Full Roll-Up 1 Januari, dan HWM aktif diperbarui.',
            example: 'Catatan: Bila Effective NAV berada di bawah atau tepat di Hurdle Rate, tidak ada Crystallization—fee bernilai Rp 0 dan HWM tetap.',
        },
        {
            id: 'drawdown',
            title: 'Drawdown & Fase Pemulihan',
            category: 'Proteksi HWM',
            badge: 'Proteksi LP',
            definition: 'Penurunan nilai NAV dari puncak sebelumnya akibat volatilitas atau koreksi pasar. Selama fase pemulihan dari Drawdown menuju kembali di atas Hurdle aktif, LP tidak dikenakan Performance Fee agar tidak terjadi penagihan ganda.',
            example: 'Contoh: Gunakan preset "Uji Koreksi · Proteksi HWM" atau tombol simulasi Drawdown di panduan untuk melihat fee langsung menjadi Rp 0.',
        },
        {
            id: 'tranche',
            title: 'Tranche / Seri Setoran',
            category: 'Unit & Roll-Up',
            badge: 'Keadilan Timing',
            definition: 'Setiap setoran modal pada tanggal berbeda dicatat sebagai Tranche (seri) terpisah selama tahun berjalan dengan Entry NAV, HWM, dan Hurdle sendiri. Unit setoran baru diterbitkan pada NAV penutupan bulan sebelumnya dan mulai aktif pada tanggal 1, sehingga top-up tidak mendilusi posisi lama maupun membuat dana baru membayar fee atas kenaikan sebelum dana tersebut masuk.',
            example: 'Contoh: Dana yang masuk pada NAV Rp 1.450 (Seri 2026-C) memiliki Hurdle Rp 1.522,50. Saat penutupan NAV Rp 1.400, seri tersebut membayar fee Rp 0.',
        },
        {
            id: 'seri-induk',
            title: 'Seri Induk & Anchor Nett NAV',
            category: 'Unit & Roll-Up',
            badge: 'Patokan Roll-Up',
            definition: 'Seri Induk adalah Tranche paling awal dalam tahun buku berjalan (umumnya 1 Januari). Anchor Nett NAV adalah Nett NAV per unit dari Seri Induk setelah Crystallization akhir tahun, yang dipakai sebagai harga acuan konversi seluruh unit saat Full Roll-Up.',
            example: 'Formula: Jumlah Unit Seragam Baru = Total Nilai Post-Roll-Up Partner ÷ Anchor Nett NAV.',
        },
        {
            id: 'full-rollup',
            title: 'Full Roll-Up (1 Januari)',
            category: 'Unit & Roll-Up',
            badge: 'Penyederhanaan Unit',
            definition: 'Peleburan seluruh Tranche (Seri Induk, 2026-A, 2026-B, dan seterusnya) menjadi satu Uniform Unit Class setiap tanggal 1 Januari pada harga Anchor Nett NAV. Proses ini menyederhanakan pencatatan dan mempertahankan nilai Rupiah nett LP. Konsekuensi yang perlu diketahui: Full Roll-Up mempertahankan nilai Rupiah nett LP, bukan HWM per seri—misalnya proteksi HWM Rp 1.450 pada Seri 2026-C ikut diseragamkan ke Anchor Nett NAV Rp 1.312,50.',
            example: 'Verifikasi: Total nilai post-roll-up seluruh partner selalu sama persis dengan Total Aset Nett partnership (selisih Rp 0).',
        },
        {
            id: 'uniform-unit-class',
            title: 'Uniform Unit Class',
            category: 'Unit & Roll-Up',
            badge: 'Kesetaraan Kelas',
            definition: 'Satu kelas unit seragam yang berlaku sama bagi seluruh LP maupun modal Co-Investment GP setelah Full Roll-Up. Semua pemegang unit memiliki hak ekonomi dan eksposur portofolio yang proporsional per unit.',
            example: 'Dampak: Karena satu kelas unit seragam, modal GP ikut dikenakan rumus fee yang sama pada tahap perhitungan seri sebelum fee pool dikreditkan kembali ke GP.',
        },
        {
            id: 'co-investment',
            title: 'GP Co-Investment & Fee Pool',
            category: 'Struktur & Pajak',
            badge: 'Alignment',
            definition: 'Modal pribadi yang ikut diinvestasikan oleh GP di dalam partnership berdampingan dengan modal LP ("skin in the game"). Fee Pool adalah akumulasi seluruh potongan Performance Fee dari semua Tranche (LP dan GP) yang kemudian dikreditkan ke akun GP pada saat Full Roll-Up.',
            example: 'Transparansi: Di grafik pembagian aset nett, Co-Investment GP ditampilkan terpisah dari Performance Fee GP agar LP selalu melihat porsi modal vs fee secara jujur.',
        },
        {
            id: 'tax-accrual',
            title: 'Tax Accrual CV & Effective NAV',
            category: 'Struktur & Pajak',
            badge: 'Pajak Entitas',
            definition: 'WHT dividen asing (mis. AS 15%, UK 0%) sudah terpotong di broker sehingga NAV bulanan sudah nett of foreign WHT. Estimasi PPh Badan atas Realized Gain dan dividen (dikurangi kredit PPh 24) diakru pada NAV final 31 Desember sebelum alokasi Performance Fee GP agar GP tidak memungut fee atas porsi pajak. Unrealized gain belum terutang PPh Badan hingga direalisasikan, dan penerbitan unit GP 31 Des merupakan realokasi kepemilikan antar-sekutu (netral pajak CV).',
            example: 'Formula: Effective NAV = (Total Aset Gross − Tax Accrual CV) ÷ Total Unit Beredar. Selisih kecil saat pelaporan SPT Badan (maks. 30 April) dicatat sebagai penyesuaian pada tahun buku berikutnya.',
        },
        {
            id: 'pajak-cv',
            title: 'Pajak Level CV (Pasal 31E & Bebas Pajak Ganda)',
            category: 'Struktur & Pajak',
            badge: 'Bebas Pajak Ganda',
            definition: 'PPh Badan atas laba portofolio dibayar di level CV dengan fasilitas Pasal 31E (tarif efektif 11% untuk omzet hingga Rp 4,8 miliar). Bagian laba yang diterima partner bukan objek PPh pribadi lagi (Pasal 4 ayat 3 huruf i UU PPh), sehingga tidak terjadi pajak ganda.',
            example: 'Garis waktu penutupan pajak: laporan tahunan broker (IBKR) terbit awal Januari → akrual pajak dicatat pada NAV final 31 Des sebelum Full Roll-Up 1 Jan → penyesuaian selisih SPT Badan (paling lambat 30 April) pada tahun buku berikutnya.',
        },
        {
            id: 'lp-gp',
            title: 'LP & GP (Mitra Kemitraan)',
            category: 'Struktur & Pajak',
            badge: 'Peran',
            definition: 'LP (Limited Partner) adalah partner penyedia modal yang mempercayakan dana untuk dikelola jangka panjang. GP (General Partner) adalah pengelola investasi yang bertanggung jawab atas riset, alokasi modal, tata kelola, dan pelaporan partnership.',
            example: 'Keselarasan: Dengan struktur 0/5/25 dan Opsi A HWM, keberhasilan ekonomi GP terikat langsung pada pertumbuhan Nilai Nett LP di atas hurdle.',
        },
    ];

    const TOUR_STEPS = [
        {
            target: '#tour-pillars',
            title: 'Prinsip 0 / 5 / 25 Kemitraan Kita',
            body: 'Empat pilar utama yang menyelaraskan kepentingan GP dan LP: 0% Management Fee, 5% Hurdle Rate sebagai milik penuh LP, 25% Performance Fee hanya atas Excess Return (no catch-up) yang dibayar dalam bentuk unit bukan uang tunai, serta proteksi Last Crystallized HWM (Opsi A).',
            tip: 'Klik ikon tanda tanya (?) di mana saja untuk membuka definisi di Glossary.',
        },
        {
            target: '#tour-controls',
            title: 'Ubah Asumsi & Uji Skenario Langsung',
            body: 'Geser Gross NAV akhir tahun atau pilih Skenario Cepat untuk melihat dampak langsung ke seluruh tabel dan grafik. Anda juga dapat membuka Tax Accrual CV dan menyesuaikan Tranche setoran di panel ini.',
            hasDemoAction: true,
        },
        {
            target: '#tour-bridge',
            title: 'Jembatan Nilai LP: Gross ke Nett',
            body: 'Ringkasan utama posisi LP dalam sekali pandang: Modal Disetor, Nilai Gross, Performance Fee, hingga Nilai Nett. Di bawahnya, batang atribusi memisahkan secara jujur antara Ekuitas LP (Nett), Co-Investment GP, dan Performance Fee GP.',
            tip: 'Warna Return Nett otomatis menyesuaikan: hijau saat positif dan merah lembut saat negatif.',
        },
        {
            target: '#tour-tranche-table',
            title: 'Keadilan Hitungan per Tranche',
            body: 'Selama tahun berjalan, setiap Tranche memiliki HWM dan Hurdle sendiri agar setoran baru tidak membayar fee atas kenaikan sebelum dana mereka masuk. Klik baris mana pun untuk membuka rincian rumus langkah demi langkah.',
            onEnter: 'selectFirstTranche',
        },
        {
            target: '#tour-rollup',
            title: 'Full Roll-Up 1 Januari & Rekonsiliasi',
            body: 'Pada awal tahun baru, seluruh Tranche dilebur menjadi satu Uniform Unit Class pada harga Anchor Nett NAV. Performance Fee GP diterbitkan sebagai unit (bukan uang tunai) sehingga ikut bergerak bersama NAV. Full Roll-Up mempertahankan nilai Rupiah nett LP dan menyeragamkan seluruh posisi ke satu HWM baru, terverifikasi oleh 4 rekonsiliasi akuntansi otomatis (Selisih Rp 0).',
        },
        {
            target: '#tour-multiyear',
            title: 'Proteksi Multi-Tahun (Opsi A HWM)',
            body: 'Gunakan slider 2027–2029 atau skenario cepat untuk menguji Drawdown dan pemulihan. Garis putus-putus Active Hurdle berbentuk tangga (step-line): tidak pernah turun saat koreksi, sehingga fee tetap Rp 0 sampai NAV benar-benar melewati HWM baru.',
            tip: 'Anda dapat mengulang panduan ini kapan saja melalui tombol "Panduan LP" di header.',
        },
    ];

    let callbacks = {};
    let stylesInjected = false;
    let activeTourIndex = -1;
    let savedNavBeforeDemo = null;
    let demoApplied = false;
    let activeCategory = 'Semua';
    let searchQuery = '';
    let highlightTimer = null;

    // DOM refs
    let welcomeEl = null;
    let tourRootEl = null;
    let tourTopEl = null;
    let tourBottomEl = null;
    let tourLeftEl = null;
    let tourRightEl = null;
    let tourRingEl = null;
    let tourCardEl = null;
    let glossaryBackdropEl = null;
    let glossaryDrawerEl = null;
    let glossaryListEl = null;
    let glossarySearchEl = null;
    let glossaryTabsEl = null;

    function escapeHtml(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (m) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[m];
        });
    }

    function injectStyles() {
        if (stylesInjected) return;
        stylesInjected = true;
        const style = document.createElement('style');
        style.id = 'gp-guide-styles';
        style.textContent = [
            '.gp-guide-backdrop-modal { position: fixed; inset: 0; background: rgba(14,35,61,0.62); backdrop-filter: blur(2px); z-index: 80; display: flex; align-items: center; justify-content: center; padding: 18px; }',
            '.gp-guide-modal { width: 100%; max-width: 540px; background: #FAF8F5; border: 1px solid #DDDAD5; border-radius: 14px; overflow: hidden; box-shadow: 0 24px 64px rgba(14,35,61,0.38); font-family: "Plus Jakarta Sans", sans-serif; }',
            '.gp-tour-root { position: fixed; inset: 0; z-index: 65; pointer-events: none; }',
            '.gp-tour-dim { position: fixed; background: rgba(14,35,61,0.56); pointer-events: auto; transition: all 0.22s ease; }',
            '.gp-tour-ring { position: fixed; border: 3px solid #C4984F; border-radius: 10px; box-shadow: 0 0 0 6px rgba(196,152,79,0.24), 0 0 24px rgba(14,35,61,0.25); pointer-events: none; transition: all 0.22s ease; z-index: 66; }',
            '.gp-tour-card { position: fixed; z-index: 70; width: min(390px, calc(100vw - 24px)); background: #FAF8F5; border: 1px solid #DDDAD5; border-top: 3px solid #C4984F; border-radius: 12px; padding: 18px 20px; box-shadow: 0 20px 52px rgba(14,35,61,0.34); pointer-events: auto; color: #27272A; font-family: "Plus Jakarta Sans", sans-serif; }',
            '@media (max-width: 767px) { .gp-tour-card { left: 12px !important; right: 12px !important; bottom: 12px !important; top: auto !important; width: auto !important; max-height: 55vh; overflow-y: auto; } }',
            '.gp-glossary-backdrop { position: fixed; inset: 0; background: rgba(14,35,61,0.48); backdrop-filter: blur(1px); z-index: 84; opacity: 0; pointer-events: none; transition: opacity 0.2s ease; }',
            '.gp-glossary-backdrop.open { opacity: 1; pointer-events: auto; }',
            '.gp-glossary-drawer { position: fixed; top: 0; right: 0; bottom: 0; width: min(460px, 100vw); background: #FAF8F5; border-left: 1px solid #DDDAD5; box-shadow: -16px 0 48px rgba(14,35,61,0.22); z-index: 85; display: flex; flex-direction: column; transform: translateX(100%); transition: transform 0.25s cubic-bezier(0.22,1,0.36,1); font-family: "Plus Jakarta Sans", sans-serif; }',
            '.gp-glossary-drawer.open { transform: translateX(0); }',
            '.gp-glossary-card { background: #FFFFFF; border: 1px solid #DDDAD5; border-radius: 10px; padding: 14px 16px; transition: border-color 0.25s ease, box-shadow 0.25s ease, background-color 0.25s ease; }',
            '.gp-glossary-card.highlighted { border-color: #C4984F !important; background: #FCF6E8 !important; box-shadow: 0 0 0 3px rgba(196,152,79,0.28); }',
            '.gp-glossary-pill { border: 1px solid #DDDAD5; background: #FFFFFF; color: #4A5F7A; padding: 5px 11px; border-radius: 999px; font-size: 11.5px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: all 0.15s ease; }',
            '.gp-glossary-pill:hover { border-color: #C4984F; color: #0E233D; }',
            '.gp-glossary-pill.active { background: #0E233D; border-color: #0E233D; color: #E0B96A; }',
            '.gp-guide-btn-primary { background: #0E233D; color: #E0B96A; border: 1px solid #0E233D; border-radius: 8px; padding: 9px 16px; font-size: 13px; font-weight: 600; cursor: pointer; transition: opacity 0.15s ease, background 0.15s ease; }',
            '.gp-guide-btn-primary:hover { background: #163356; }',
            '.gp-guide-btn-secondary { background: #FFFFFF; color: #0E233D; border: 1px solid #DDDAD5; border-radius: 8px; padding: 9px 15px; font-size: 13px; font-weight: 600; cursor: pointer; transition: border-color 0.15s ease, background 0.15s ease; }',
            '.gp-guide-btn-secondary:hover { border-color: #C4984F; background: #F1EEE8; }',
            '.gp-guide-btn-demo { display: inline-flex; align-items: center; gap: 6px; background: #FCF6E8; color: #85652B; border: 1px solid #C4984F; border-radius: 7px; padding: 7px 12px; font-size: 12px; font-weight: 700; cursor: pointer; transition: background 0.15s ease; }',
            '.gp-guide-btn-demo:hover { background: #F3E4BF; }',
            '.gp-guide-btn-demo.active { background: #0E233D; color: #E0B96A; border-color: #0E233D; }',
            '.gp-glossary-trigger { display: inline-flex; align-items: center; justify-content: center; width: 17px; height: 17px; border-radius: 999px; font-size: 10.5px; font-weight: 700; border: 1px solid currentColor; opacity: 0.72; cursor: pointer; vertical-align: middle; line-height: 1; padding: 0; background: transparent; color: inherit; transition: opacity 0.15s ease, transform 0.15s ease; }',
            '.gp-glossary-trigger:hover { opacity: 1; transform: scale(1.08); }',
            '@media print { .gp-guide-backdrop-modal, .gp-tour-root, .gp-glossary-backdrop, .gp-glossary-drawer { display: none !important; } }',
        ].join('\n');
        document.head.appendChild(style);
    }

    function markSeen() {
        try {
            localStorage.setItem(STORAGE_KEY, 'seen');
        } catch (_err) {
            // ignore storage errors in private browsing
        }
    }

    function hasSeen() {
        try {
            return localStorage.getItem(STORAGE_KEY) === 'seen';
        } catch (_err) {
            return false;
        }
    }

    // ---------- Welcome Modal ----------
    function showWelcomeModal() {
        if (welcomeEl) return;
        injectStyles();

        const wrap = document.createElement('div');
        wrap.className = 'gp-guide-backdrop-modal';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.setAttribute('aria-labelledby', 'gp-welcome-title');
        wrap.innerHTML = [
            '<div class="gp-guide-modal">',
            '  <div style="background:#0E233D;padding:24px 28px 22px;color:#FAF8F5;position:relative;">',
            '    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#E0B96A;margin-bottom:8px;">Ganetika Capital Partners</div>',
            '    <h2 id="gp-welcome-title" style="font-family:\'EB Garamond\',Georgia,serif;font-size:28px;line-height:1.18;font-weight:700;margin:0;color:#FAF8F5;">Selamat datang di Fee &amp; Roll-Up Simulator</h2>',
            '    <button type="button" data-welcome-action="skip" aria-label="Tutup sambutan" style="position:absolute;top:16px;right:16px;background:transparent;border:none;color:#B6C2D2;font-size:22px;line-height:1;cursor:pointer;padding:4px 8px;">&times;</button>',
            '  </div>',
            '  <div style="padding:22px 28px 24px;">',
            '    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#27272A;">Ruang interaktif ini memakai <strong>data ilustratif</strong> agar Anda dapat memahami mekanisme <strong>0/5/25</strong>, <strong>High Water Mark (HWM)</strong>, dan <strong>Full Roll-Up</strong> secara jernih dan transparan.</p>',
            '    <p style="margin:0 0 18px;font-size:13px;line-height:1.55;color:#4A5F7A;">Seluruh perhitungan dihitung langsung di browser Anda—silakan geser asumsi NAV atau ubah skenario dengan bebas tanpa memengaruhi data partnership sesungguhnya.</p>',
            '    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:22px;">',
            '      <span style="background:#F1EEE8;border:1px solid #DDDAD5;border-radius:999px;padding:5px 11px;font-size:11.5px;font-weight:700;color:#0E233D;">0% Management Fee</span>',
            '      <span style="background:#F1EEE8;border:1px solid #DDDAD5;border-radius:999px;padding:5px 11px;font-size:11.5px;font-weight:700;color:#0E233D;">5% Hurdle Rate</span>',
            '      <span style="background:#FCF6E8;border:1px solid #E5CFA0;border-radius:999px;padding:5px 11px;font-size:11.5px;font-weight:700;color:#85652B;">25% Performance Fee &amp; Opsi A HWM</span>',
            '    </div>',
            '    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">',
            '      <button type="button" class="gp-guide-btn-primary" data-welcome-action="start" style="flex:1 1 auto;">Mulai Panduan Singkat (6 Langkah)</button>',
            '      <button type="button" class="gp-guide-btn-secondary" data-welcome-action="skip">Langsung ke Simulator</button>',
            '    </div>',
            '    <div style="margin-top:14px;text-align:center;">',
            '      <button type="button" data-welcome-action="glossary" style="background:transparent;border:none;color:#85652B;font-size:12.5px;font-weight:600;cursor:pointer;text-decoration:underline;text-underline-offset:3px;">Buka Glossary Istilah Partnership</button>',
            '    </div>',
            '  </div>',
            '</div>',
        ].join('');

        wrap.addEventListener('click', function (e) {
            if (e.target === wrap) {
                closeWelcomeModal(true);
                return;
            }
            const btn = e.target.closest('[data-welcome-action]');
            if (!btn) return;
            const act = btn.getAttribute('data-welcome-action');
            if (act === 'start') {
                closeWelcomeModal(true);
                startTour(0);
            } else if (act === 'glossary') {
                closeWelcomeModal(true);
                openGlossary();
            } else {
                closeWelcomeModal(true);
            }
        });

        document.body.appendChild(wrap);
        welcomeEl = wrap;
    }

    function closeWelcomeModal(persist) {
        if (persist) markSeen();
        if (welcomeEl && welcomeEl.parentNode) {
            welcomeEl.parentNode.removeChild(welcomeEl);
        }
        welcomeEl = null;
    }

    // ---------- 6-Step Interactive Spotlight Tour ----------
    function ensureTourDom() {
        if (tourRootEl) return;
        injectStyles();

        tourRootEl = document.createElement('div');
        tourRootEl.className = 'gp-tour-root';

        tourTopEl = document.createElement('div');
        tourTopEl.className = 'gp-tour-dim';
        tourBottomEl = document.createElement('div');
        tourBottomEl.className = 'gp-tour-dim';
        tourLeftEl = document.createElement('div');
        tourLeftEl.className = 'gp-tour-dim';
        tourRightEl = document.createElement('div');
        tourRightEl.className = 'gp-tour-dim';
        tourRingEl = document.createElement('div');
        tourRingEl.className = 'gp-tour-ring';
        tourCardEl = document.createElement('div');
        tourCardEl.className = 'gp-tour-card';
        tourCardEl.setAttribute('role', 'dialog');
        tourCardEl.setAttribute('aria-modal', 'false');

        [tourTopEl, tourBottomEl, tourLeftEl, tourRightEl].forEach(function (dim) {
            dim.addEventListener('click', closeTour);
            tourRootEl.appendChild(dim);
        });
        tourRootEl.appendChild(tourRingEl);
        tourRootEl.appendChild(tourCardEl);
        document.body.appendChild(tourRootEl);
    }

    function getTargetElement(step) {
        if (!step || !step.target) return null;
        return document.querySelector(step.target);
    }

    function positionSpotlight() {
        if (activeTourIndex < 0 || !tourRootEl) return;
        const step = TOUR_STEPS[activeTourIndex];
        const target = getTargetElement(step);
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const pad = 8;

        if (!target) {
            tourTopEl.style.cssText = 'top:0;left:0;width:100vw;height:100vh;';
            tourBottomEl.style.cssText = 'display:none;';
            tourLeftEl.style.cssText = 'display:none;';
            tourRightEl.style.cssText = 'display:none;';
            tourRingEl.style.cssText = 'display:none;';
            tourCardEl.style.left = Math.max(12, (vw - 390) / 2) + 'px';
            tourCardEl.style.top = Math.max(20, (vh - 260) / 2) + 'px';
            return;
        }

        const r = target.getBoundingClientRect();
        const top = Math.max(0, r.top - pad);
        const left = Math.max(0, r.left - pad);
        const bottom = Math.min(vh, r.bottom + pad);
        const right = Math.min(vw, r.right + pad);
        const width = Math.max(0, right - left);
        const height = Math.max(0, bottom - top);

        // 4-panel cutout backdrop
        tourTopEl.style.cssText = 'top:0;left:0;width:' + vw + 'px;height:' + top + 'px;';
        tourBottomEl.style.cssText = 'top:' + bottom + 'px;left:0;width:' + vw + 'px;height:' + Math.max(0, vh - bottom) + 'px;';
        tourLeftEl.style.cssText = 'top:' + top + 'px;left:0;width:' + left + 'px;height:' + height + 'px;';
        tourRightEl.style.cssText = 'top:' + top + 'px;left:' + right + 'px;width:' + Math.max(0, vw - right) + 'px;height:' + height + 'px;';

        tourRingEl.style.cssText = 'top:' + top + 'px;left:' + left + 'px;width:' + width + 'px;height:' + height + 'px;';

        // Desktop popover placement
        if (vw >= 768) {
            const cardRect = tourCardEl.getBoundingClientRect();
            const cw = cardRect.width || 390;
            const ch = cardRect.height || 230;
            const gap = 16;

            let cardLeft = left;
            let cardTop = bottom + gap;

            // Prefer right side for narrow tall sidebar controls
            if (r.width < vw * 0.42 && vw - right >= cw + gap + 12) {
                cardLeft = right + gap;
                cardTop = Math.max(16, Math.min(vh - ch - 16, top + 24));
            } else if (bottom + gap + ch <= vh - 12) {
                cardTop = bottom + gap;
                cardLeft = Math.max(14, Math.min(vw - cw - 14, left));
            } else if (top - gap - ch >= 12) {
                cardTop = top - gap - ch;
                cardLeft = Math.max(14, Math.min(vw - cw - 14, left));
            } else {
                // Target fills viewport vertically: dock cleanly to right or bottom-right
                cardLeft = Math.max(14, vw - cw - 20);
                cardTop = Math.max(76, vh - ch - 20);
            }

            tourCardEl.style.left = Math.round(cardLeft) + 'px';
            tourCardEl.style.top = Math.round(cardTop) + 'px';
            tourCardEl.style.right = 'auto';
            tourCardEl.style.bottom = 'auto';
        }
    }

    function renderTourCard() {
        const step = TOUR_STEPS[activeTourIndex];
        const total = TOUR_STEPS.length;
        const isFirst = activeTourIndex === 0;
        const isLast = activeTourIndex === total - 1;

        const dots = TOUR_STEPS.map(function (_s, idx) {
            const active = idx === activeTourIndex;
            const done = idx < activeTourIndex;
            const color = active ? '#C4984F' : (done ? '#0E233D' : '#DDDAD5');
            const w = active ? '18px' : '7px';
            return '<span style="display:inline-block;height:7px;width:' + w + ';border-radius:999px;background:' + color + ';transition:all 0.2s ease;"></span>';
        }).join('');

        let demoHtml = '';
        if (step.hasDemoAction) {
            const label = demoApplied ? 'Kembalikan NAV Semula (Rp ' + formatSimpleId(savedNavBeforeDemo) + ')' : 'Coba Langsung: Simulasikan Drawdown (NAV Rp 950)';
            demoHtml = [
                '<div style="margin-top:12px;">',
                '  <button type="button" data-tour-action="demo-nav" class="gp-guide-btn-demo' + (demoApplied ? ' active' : '') + '">',
                '    <span>' + escapeHtml(label) + '</span>',
                '  </button>',
                demoApplied
                    ? '  <div style="margin-top:6px;font-size:11.5px;color:#2E7D4F;font-weight:600;">Perhatikan Performance Fee LP langsung turun menjadi Rp 0.</div>'
                    : '',
                '</div>',
            ].join('');
        }

        const tipHtml = step.tip
            ? '<div style="margin-top:10px;padding:8px 10px;border-radius:7px;background:#F1EEE8;font-size:11.5px;line-height:1.45;color:#4A5F7A;">' + escapeHtml(step.tip) + '</div>'
            : '';

        tourCardEl.innerHTML = [
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">',
            '  <span style="font-size:10.5px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#85652B;">Langkah ' + (activeTourIndex + 1) + ' dari ' + total + '</span>',
            '  <button type="button" data-tour-action="close" aria-label="Tutup panduan" style="background:transparent;border:none;color:#71717A;font-size:18px;line-height:1;cursor:pointer;padding:2px 6px;">&times;</button>',
            '</div>',
            '<h3 style="font-family:\'EB Garamond\',Georgia,serif;font-size:21px;line-height:1.22;font-weight:700;color:#0E233D;margin:0 0 8px;">' + escapeHtml(step.title) + '</h3>',
            '<p style="margin:0;font-size:13px;line-height:1.58;color:#27272A;">' + escapeHtml(step.body) + '</p>',
            demoHtml,
            tipHtml,
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:16px;padding-top:12px;border-top:1px solid #EAE5DB;">',
            '  <div style="display:flex;align-items:center;gap:5px;">' + dots + '</div>',
            '  <div style="display:flex;align-items:center;gap:6px;">',
            isFirst ? '' : '    <button type="button" data-tour-action="prev" class="gp-guide-btn-secondary" style="padding:6px 11px;font-size:12px;">Kembali</button>',
            isLast
                ? '    <button type="button" data-tour-action="finish" class="gp-guide-btn-primary" style="padding:6px 13px;font-size:12px;">Selesai</button>'
                : '    <button type="button" data-tour-action="next" class="gp-guide-btn-primary" style="padding:6px 13px;font-size:12px;">Lanjut &rarr;</button>',
            '  </div>',
            '</div>',
        ].join('');

        tourCardEl.querySelectorAll('[data-tour-action]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const act = btn.getAttribute('data-tour-action');
                if (act === 'next') goToStep(activeTourIndex + 1);
                else if (act === 'prev') goToStep(activeTourIndex - 1);
                else if (act === 'demo-nav') toggleDemoDrawdown();
                else if (act === 'finish' || act === 'close') closeTour();
            });
        });
    }

    function formatSimpleId(val) {
        const n = Math.round(Number(val) || 0);
        return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    }

    function toggleDemoDrawdown() {
        if (!callbacks.getNav || !callbacks.setNav) return;
        if (!demoApplied) {
            savedNavBeforeDemo = callbacks.getNav();
            demoApplied = true;
            callbacks.setNav(950);
        } else {
            demoApplied = false;
            if (savedNavBeforeDemo != null) {
                callbacks.setNav(savedNavBeforeDemo);
            }
            savedNavBeforeDemo = null;
        }
        renderTourCard();
        positionSpotlight();
    }

    function restoreDemoNavIfNeeded() {
        if (demoApplied && savedNavBeforeDemo != null && callbacks.setNav) {
            callbacks.setNav(savedNavBeforeDemo);
        }
        demoApplied = false;
        savedNavBeforeDemo = null;
    }

    function goToStep(index) {
        if (index < 0 || index >= TOUR_STEPS.length) {
            closeTour();
            return;
        }
        activeTourIndex = index;
        const step = TOUR_STEPS[activeTourIndex];
        if (step.onEnter === 'selectFirstTranche' && typeof callbacks.selectFirstTranche === 'function') {
            callbacks.selectFirstTranche();
        }
        const target = getTargetElement(step);
        if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
        renderTourCard();
        positionSpotlight();
        setTimeout(positionSpotlight, 260);
        setTimeout(positionSpotlight, 520);
    }

    function onWindowChange() {
        if (activeTourIndex >= 0) positionSpotlight();
    }

    function onKeyDown(e) {
        if (e.key === 'Escape') {
            if (welcomeEl) {
                closeWelcomeModal(true);
            } else if (activeTourIndex >= 0) {
                closeTour();
            } else if (glossaryDrawerEl && glossaryDrawerEl.classList.contains('open')) {
                closeGlossary();
            }
        } else if (activeTourIndex >= 0) {
            if (e.key === 'ArrowRight') {
                e.preventDefault();
                if (activeTourIndex < TOUR_STEPS.length - 1) goToStep(activeTourIndex + 1);
                else closeTour();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                if (activeTourIndex > 0) goToStep(activeTourIndex - 1);
            }
        }
    }

    function startTour(stepIndex) {
        closeWelcomeModal(true);
        closeGlossary();
        if (callbacks.isPresentationMode && callbacks.isPresentationMode()) return;
        ensureTourDom();
        markSeen();
        window.addEventListener('resize', onWindowChange);
        window.addEventListener('scroll', onWindowChange, true);
        goToStep(typeof stepIndex === 'number' ? stepIndex : 0);
    }

    function closeTour() {
        restoreDemoNavIfNeeded();
        activeTourIndex = -1;
        window.removeEventListener('resize', onWindowChange);
        window.removeEventListener('scroll', onWindowChange, true);
        if (tourRootEl && tourRootEl.parentNode) {
            tourRootEl.parentNode.removeChild(tourRootEl);
        }
        tourRootEl = null;
        tourTopEl = tourBottomEl = tourLeftEl = tourRightEl = tourRingEl = tourCardEl = null;
    }

    // ---------- Partnership Glossary Slide-Over Drawer ----------
    function ensureGlossaryDom() {
        if (glossaryDrawerEl) return;
        injectStyles();

        glossaryBackdropEl = document.createElement('div');
        glossaryBackdropEl.className = 'gp-glossary-backdrop';
        glossaryBackdropEl.addEventListener('click', closeGlossary);

        glossaryDrawerEl = document.createElement('aside');
        glossaryDrawerEl.className = 'gp-glossary-drawer';
        glossaryDrawerEl.setAttribute('role', 'dialog');
        glossaryDrawerEl.setAttribute('aria-modal', 'true');
        glossaryDrawerEl.setAttribute('aria-label', 'Glossary Istilah Partnership');

        glossaryDrawerEl.innerHTML = [
            '<div style="background:#0E233D;padding:20px 22px 18px;color:#FAF8F5;flex-shrink:0;">',
            '  <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">',
            '    <div>',
            '      <div style="font-size:10px;font-weight:700;letter-spacing:0.11em;text-transform:uppercase;color:#E0B96A;margin-bottom:4px;">Ganetika Capital Partners</div>',
            '      <h2 style="font-family:\'EB Garamond\',Georgia,serif;font-size:25px;line-height:1.15;font-weight:700;margin:0;color:#FAF8F5;">Glossary Istilah Partnership</h2>',
            '    </div>',
            '    <button type="button" id="gp-glossary-close" aria-label="Tutup Glossary" style="background:transparent;border:none;color:#B6C2D2;font-size:24px;line-height:1;cursor:pointer;padding:2px 6px;">&times;</button>',
            '  </div>',
            '  <p style="margin:8px 0 0;font-size:12.5px;line-height:1.45;color:#D5DDE8;">Definisi ringkas istilah investasi &amp; mekanisme kemitraan dalam bahasa yang mudah dipahami.</p>',
            '</div>',
            '<div style="padding:14px 18px 10px;border-bottom:1px solid #DDDAD5;background:#F1EEE8;">',
            '  <input id="gp-glossary-search" type="search" placeholder="Cari istilah, mis. HWM, Hurdle, Roll-Up..." style="width:100%;background:#FFFFFF;border:1px solid #DDDAD5;border-radius:8px;padding:9px 12px;font-size:13px;color:#0E233D;outline:none;font-family:\'Plus Jakarta Sans\',sans-serif;">',
            '  <div id="gp-glossary-tabs" style="display:flex;gap:6px;overflow-x:auto;padding-top:10px;padding-bottom:2px;"></div>',
            '</div>',
            '<div id="gp-glossary-list" style="flex:1 1 auto;overflow-y:auto;padding:16px 18px 28px;display:flex;flex-direction:column;gap:12px;"></div>',
        ].join('');

        document.body.appendChild(glossaryBackdropEl);
        document.body.appendChild(glossaryDrawerEl);

        glossarySearchEl = glossaryDrawerEl.querySelector('#gp-glossary-search');
        glossaryTabsEl = glossaryDrawerEl.querySelector('#gp-glossary-tabs');
        glossaryListEl = glossaryDrawerEl.querySelector('#gp-glossary-list');

        glossaryDrawerEl.querySelector('#gp-glossary-close').addEventListener('click', closeGlossary);
        glossarySearchEl.addEventListener('input', function (e) {
            searchQuery = e.target.value.trim().toLowerCase();
            renderGlossaryList();
        });

        renderGlossaryTabs();
        renderGlossaryList();
    }

    function renderGlossaryTabs() {
        if (!glossaryTabsEl) return;
        glossaryTabsEl.innerHTML = GLOSSARY_CATEGORIES.map(function (cat) {
            const active = cat === activeCategory ? ' active' : '';
            return '<button type="button" class="gp-glossary-pill' + active + '" data-cat="' + escapeHtml(cat) + '">' + escapeHtml(cat) + '</button>';
        }).join('');
        glossaryTabsEl.querySelectorAll('[data-cat]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                activeCategory = btn.getAttribute('data-cat');
                renderGlossaryTabs();
                renderGlossaryList();
            });
        });
    }

    function renderGlossaryList() {
        if (!glossaryListEl) return;
        const filtered = GLOSSARY_TERMS.filter(function (term) {
            const catOk = activeCategory === 'Semua' || term.category === activeCategory;
            if (!catOk) return false;
            if (!searchQuery) return true;
            const hay = (term.title + ' ' + term.category + ' ' + term.badge + ' ' + term.definition + ' ' + term.example).toLowerCase();
            return hay.indexOf(searchQuery) !== -1;
        });

        if (filtered.length === 0) {
            glossaryListEl.innerHTML = '<div style="text-align:center;padding:36px 12px;color:#71717A;font-size:13px;">Istilah tidak ditemukan untuk kata kunci tersebut. Coba ketik <strong>HWM</strong>, <strong>Hurdle</strong>, atau <strong>Roll-Up</strong>.</div>';
            return;
        }

        glossaryListEl.innerHTML = filtered.map(function (term) {
            return [
                '<article id="glossary-card-' + escapeHtml(term.id) + '" class="gp-glossary-card">',
                '  <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:6px;">',
                '    <h3 style="font-family:\'EB Garamond\',Georgia,serif;font-size:19px;line-height:1.2;font-weight:700;color:#0E233D;margin:0;">' + escapeHtml(term.title) + '</h3>',
                '    <span style="flex-shrink:0;background:#F1EEE8;color:#85652B;border:1px solid #E2D9C5;border-radius:999px;padding:2px 8px;font-size:10px;font-weight:700;white-space:nowrap;">' + escapeHtml(term.badge) + '</span>',
                '  </div>',
                '  <p style="margin:0 0 8px;font-size:12.8px;line-height:1.58;color:#27272A;">' + escapeHtml(term.definition) + '</p>',
                '  <div style="font-size:11.8px;line-height:1.5;color:#4A5F7A;font-style:italic;background:#FAF8F5;border-left:2px solid #C4984F;padding:6px 10px;border-radius:0 6px 6px 0;">' + escapeHtml(term.example) + '</div>',
                '</article>',
            ].join('');
        }).join('');
    }

    function openGlossary(termId) {
        if (activeTourIndex >= 0) closeTour();
        ensureGlossaryDom();

        if (termId) {
            activeCategory = 'Semua';
            searchQuery = '';
            if (glossarySearchEl) glossarySearchEl.value = '';
            renderGlossaryTabs();
            renderGlossaryList();
        }

        glossaryBackdropEl.classList.add('open');
        glossaryDrawerEl.classList.add('open');

        if (termId) {
            setTimeout(function () {
                const card = document.getElementById('glossary-card-' + termId);
                if (!card) return;
                glossaryDrawerEl.querySelectorAll('.gp-glossary-card.highlighted').forEach(function (el) {
                    el.classList.remove('highlighted');
                });
                card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                card.classList.add('highlighted');
                if (highlightTimer) clearTimeout(highlightTimer);
                highlightTimer = setTimeout(function () {
                    card.classList.remove('highlighted');
                }, 2600);
            }, 180);
        }
    }

    function closeGlossary() {
        if (glossaryBackdropEl) glossaryBackdropEl.classList.remove('open');
        if (glossaryDrawerEl) glossaryDrawerEl.classList.remove('open');
    }

    // Bind global glossary triggers via delegation
    function bindGlobalTriggers() {
        document.addEventListener('click', function (e) {
            const trigger = e.target.closest('[data-glossary]');
            if (!trigger) return;
            e.preventDefault();
            e.stopPropagation();
            const termId = trigger.getAttribute('data-glossary');
            openGlossary(termId || undefined);
        });
        document.addEventListener('keydown', onKeyDown);
    }

    let initialized = false;
    function init(opts) {
        callbacks = opts || {};
        injectStyles();
        if (!initialized) {
            initialized = true;
            bindGlobalTriggers();
        }
    }

    function maybeShowWelcome() {
        if (!hasSeen()) {
            setTimeout(function () {
                if (!callbacks.isPresentationMode || !callbacks.isPresentationMode()) {
                    showWelcomeModal();
                }
            }, 250);
        }
    }

    root.GanetikaSimulatorGuide = {
        init: init,
        maybeShowWelcome: maybeShowWelcome,
        startTour: startTour,
        closeTour: closeTour,
        openGlossary: openGlossary,
        closeGlossary: closeGlossary,
        GLOSSARY_TERMS: GLOSSARY_TERMS,
    };
})(window);
