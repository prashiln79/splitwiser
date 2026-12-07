import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type ZigzagArtKind =
  | 'personal'
  | 'splits'
  | 'friends'
  | 'currency'
  | 'charts'
  | 'categories'
  | 'settlements'
  | 'offline'
  | 'security'
  | 'diamond'
  | 'megaphone';

@Component({
  selector: 'app-zigzag-art',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (kind()) {
      @case ('personal') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-inf" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
            <linearGradient id="g-inf-l" x1="28" y1="68" x2="142" y2="152" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#6EE7B7" />
              <stop offset="55%" stop-color="#10B981" />
              <stop offset="100%" stop-color="#047857" />
            </linearGradient>
            <linearGradient id="g-inf-r" x1="138" y1="68" x2="246" y2="152" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#2DD4BF" />
              <stop offset="60%" stop-color="#059669" />
              <stop offset="100%" stop-color="#064E3B" />
            </linearGradient>
          </defs>
          <ellipse cx="136" cy="192" rx="92" ry="11" fill="url(#sh-inf)" />
          <polygon points="108,112 138,144 166,112 138,84" fill="#064E3B" />
          <polygon points="30,112 52,70 96,68 88,92 58,112" fill="#6EE7B7" stroke="rgba(255,255,255,0.22)" stroke-width="0.7" />
          <polygon points="58,112 88,92 126,112 96,154 52,152 30,112" fill="url(#g-inf-l)" stroke="rgba(255,255,255,0.18)" stroke-width="0.7" />
          <polygon points="96,68 142,112 114,114 88,92" fill="#34D399" stroke="rgba(255,255,255,0.22)" stroke-width="0.7" />
          <polygon points="58,112 76,90 100,112 76,134" fill="var(--bg)" />
          <polygon points="58,112 76,134 96,154 52,152" fill="#047857" opacity="0.88" />
          <polygon points="122,112 162,68 206,70 190,94 148,112" fill="#5EEAD4" stroke="rgba(255,255,255,0.25)" stroke-width="0.7" />
          <polygon points="148,112 190,94 226,112 206,152 162,154 122,112" fill="url(#g-inf-r)" stroke="rgba(255,255,255,0.18)" stroke-width="0.7" />
          <polygon points="162,68 206,70 190,94 162,94" fill="#A7F3D0" stroke="rgba(255,255,255,0.25)" stroke-width="0.7" />
          <polygon points="154,112 178,90 202,112 178,134" fill="var(--bg)" />
          <polygon points="178,134 202,112 226,112 206,152 162,154" fill="#065F46" opacity="0.92" />
          <polygon points="118,112 140,94 156,112 138,130" fill="#10B981" stroke="rgba(255,255,255,0.28)" stroke-width="0.7" />
          <g transform="translate(198, 28)">
            <polygon points="16,0 32,0 36,4 36,20 52,20 56,24 56,40 36,40 36,56 32,60 16,60 16,40 0,40 0,20 16,20" fill="#9A3412" />
            <polygon points="14,0 30,0 30,18 48,18 48,34 30,34 30,52 14,52 14,34 -2,34 -2,18 14,18" fill="#F97316" stroke="rgba(255,255,255,0.25)" stroke-width="0.7" />
            <polygon points="14,0 30,0 30,18 14,18" fill="#FDBA74" />
            <polygon points="-2,18 14,18 14,34 -2,34" fill="#FB923C" />
          </g>
          <polygon points="48,44 52,54 62,58 52,62 48,72 44,62 34,58 44,54" fill="#34D399" />
          <polygon points="246,120 249,127 256,130 249,133 246,140 243,133 236,130 243,127" fill="#FB923C" />
        </svg>
      }

      @case ('splits') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-sp" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="140" cy="196" rx="94" ry="11" fill="url(#sh-sp)" />
          <g transform="rotate(-9 112 108)">
            <polygon points="56,28 170,28 170,174 156,164 142,174 128,164 114,174 100,164 86,174 72,164 56,174" fill="#065F46" opacity="0.28" />
            <polygon points="48,22 162,22 162,168 148,158 134,168 120,158 106,168 92,158 78,168 64,158 48,168" fill="var(--art-paper-top)" stroke="var(--border)" stroke-width="1" />
            <polygon points="108,22 162,22 162,168 148,158 134,168 120,158 108,166" fill="var(--art-paper-side)" opacity="0.55" />
            <polygon points="62,40 148,40 142,52 62,52" fill="#10B981" />
            <polygon points="62,40 108,40 100,52 62,52" fill="#34D399" />
            <polygon points="62,68 104,68 100,76 62,76" fill="#34D399" />
            <polygon points="122,68 148,68 148,76 118,76" fill="#FB923C" />
            <polygon points="62,90 96,90 92,98 62,98" fill="#10B981" />
            <polygon points="116,90 148,90 148,98 112,98" fill="#0D9488" />
            <polygon points="62,112 110,112 106,120 62,120" fill="#34D399" />
            <polygon points="126,112 148,112 148,120 122,120" fill="#EA580C" />
            <polygon points="62,134 148,134 148,142 62,142" fill="#18221D" opacity="0.28" />
          </g>
          <g transform="translate(148, 92)">
            <path d="M12,48 A44,32 0 0,0 100,48 L100,60 A44,32 0 0,1 12,60 Z" fill="#064E3B" />
            <path d="M56,46 L12,46 A44,32 0 1,0 56,14 Z" fill="#078B61" stroke="rgba(255,255,255,0.22)" stroke-width="0.7" />
            <path d="M56,46 L12,46 A44,32 0 0,1 56,14 Z" fill="#34D399" stroke="rgba(255,255,255,0.24)" stroke-width="0.7" />
            <g transform="translate(8, -10)">
              <path d="M56,44 L98,44 L98,54 A42,30 0 0,1 56,54 Z" fill="#9A3412" />
              <path d="M56,44 L56,14 A42,30 0 0,1 98,44 Z" fill="#F97316" stroke="rgba(255,255,255,0.28)" stroke-width="0.7" />
              <polygon points="56,14 82,22 56,44" fill="#FDBA74" opacity="0.75" />
            </g>
          </g>
        </svg>
      }

      @case ('friends') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-fr" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="140" cy="195" rx="98" ry="11" fill="url(#sh-fr)" />
          <polygon points="34,166 44,122 86,122 96,166" fill="#0D9488" stroke="rgba(255,255,255,0.2)" stroke-width="0.7" />
          <polygon points="65,122 86,122 96,166 65,166" fill="#115E59" />
          <polygon points="48,88 65,70 82,88 76,112 54,112" fill="#5EEAD4" stroke="rgba(255,255,255,0.24)" stroke-width="0.7" />
          <polygon points="65,70 82,88 76,112 65,112" fill="#14B8A6" />
          <g transform="translate(6, 12)">
            <polygon points="184,166 194,122 236,122 246,166" fill="#FB923C" stroke="rgba(255,255,255,0.2)" stroke-width="0.7" />
            <polygon points="215,122 236,122 246,166 215,166" fill="#C2410C" />
            <polygon points="198,88 215,70 232,88 226,112 204,112" fill="#FDBA74" stroke="rgba(255,255,255,0.24)" stroke-width="0.7" />
            <polygon points="215,70 232,88 226,112 215,112" fill="#EA580C" />
          </g>
          <polygon points="94,178 110,118 170,118 186,178" fill="#10B981" stroke="rgba(255,255,255,0.25)" stroke-width="0.8" />
          <polygon points="140,118 170,118 186,178 140,178" fill="#047857" />
          <polygon points="122,118 140,140 158,118" fill="#A7F3D0" opacity="0.85" />
          <polygon points="116,70 140,44 164,70 154,106 126,106" fill="#6EE7B7" stroke="rgba(255,255,255,0.28)" stroke-width="0.8" />
          <polygon points="140,44 164,70 154,106 140,106" fill="#059669" />
          <g transform="translate(194, 12) rotate(8)">
            <polygon points="0,6 50,0 56,50 6,56" fill="var(--art-slate-top)" stroke="var(--art-slate-stroke)" stroke-width="1.2" />
            <polygon points="27,3 50,0 56,50 29,53" fill="var(--art-slate-side)" />
            <rect x="9" y="9" width="13" height="13" rx="2.5" fill="#34D399" />
            <rect x="31" y="7" width="13" height="13" rx="2.5" fill="#A7F3D0" />
            <rect x="11" y="31" width="13" height="13" rx="2.5" fill="#FB923C" />
            <rect x="33" y="31" width="6" height="6" rx="1.2" fill="#34D399" />
            <rect x="41" y="38" width="6" height="6" rx="1.2" fill="#6EE7B7" />
          </g>
          <polygon points="52,44 56,52 64,56 56,60 52,68 48,60 40,56 48,52" fill="#34D399" />
        </svg>
      }

      @case ('currency') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-cur" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="140" cy="196" rx="94" ry="11" fill="url(#sh-cur)" />
          <g transform="translate(46, 36)">
            <circle cx="52" cy="54" r="46" fill="#064E3B" />
            <circle cx="46" cy="46" r="46" fill="#078B61" stroke="rgba(255,255,255,0.28)" stroke-width="0.9" />
            <polygon points="46,0 92,46 46,92" fill="#059669" opacity="0.65" />
            <polygon points="46,0 14,14 46,46" fill="#6EE7B7" opacity="0.45" />
            <circle cx="46" cy="46" r="36" fill="none" stroke="#A7F3D0" stroke-width="1.4" opacity="0.55" />
            <path d="M32 28h28M32 40h28M36 28c10 0 16 6 16 14 0 8-6 14-16 14h-4l20 18" stroke="#FFFFFF" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" />
          </g>
          <g transform="translate(132, 88)">
            <circle cx="54" cy="54" r="46" fill="#0F766E" />
            <circle cx="46" cy="46" r="46" fill="var(--art-slate-top)" stroke="#34D399" stroke-width="1.6" />
            <polygon points="46,0 92,46 46,92" fill="#115E59" opacity="0.65" />
            <polygon points="14,14 46,0 46,46" fill="#2DD4BF" opacity="0.32" />
            <circle cx="46" cy="46" r="36" fill="none" stroke="#6EE7B7" stroke-width="1.5" opacity="0.72" />
            <path d="M46 20v52M57 32c-2-5-18-5-19 2-1 8 21 7 20 17-1 8-19 8-22 2" stroke="#A7F3D0" stroke-width="6.2" stroke-linecap="round" stroke-linejoin="round" />
          </g>
          <path d="M148 34c26 0 46 12 56 28" stroke="#EA580C" stroke-width="5.5" stroke-linecap="round" />
          <polygon points="210,72 192,62 208,50" fill="#EA580C" />
          <path d="M124 182c-26 0-46-12-56-28" stroke="#0D9488" stroke-width="5.5" stroke-linecap="round" />
          <polygon points="62,144 80,154 64,166" fill="#0D9488" />
        </svg>
      }

      @case ('charts') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-ch" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="140" cy="196" rx="98" ry="11" fill="url(#sh-ch)" />
          <polygon points="28,170 52,158 252,158 228,170" fill="var(--border)" />
          <polygon points="28,170 228,170 228,178 28,178" fill="#065F46" opacity="0.35" />
          <polygon points="44,122 60,114 78,122 62,130" fill="#A7F3D0" />
          <polygon points="44,122 62,130 62,164 44,164" fill="#34D399" />
          <polygon points="62,130 78,122 78,164 62,164" fill="#059669" />
          <polygon points="90,98 106,90 124,98 108,106" fill="#6EE7B7" />
          <polygon points="90,98 108,106 108,164 90,164" fill="#10B981" />
          <polygon points="108,106 124,98 124,164 108,164" fill="#047857" />
          <polygon points="136,76 152,68 170,76 154,84" fill="#5EEAD4" />
          <polygon points="136,76 154,84 154,164 136,164" fill="#0D9488" />
          <polygon points="154,84 170,76 170,164 154,164" fill="#115E59" />
          <polygon points="182,52 198,44 216,52 200,60" fill="#FDBA74" />
          <polygon points="182,52 200,60 200,164 182,164" fill="var(--art-slate-top)" stroke="var(--art-slate-stroke)" stroke-width="0.7" />
          <polygon points="200,60 216,52 216,164 200,164" fill="var(--art-slate-side)" stroke="var(--art-slate-stroke)" stroke-width="0.7" />
          <polyline points="46,96 98,74 146,52 214,22" stroke="#F97316" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" />
          <polygon points="204,12 232,16 218,40" fill="#EA580C" />
          <polygon points="204,12 232,16 212,26" fill="#FDBA74" />
          <polygon points="56,38 60,46 68,50 60,54 56,62 52,54 44,50 52,46" fill="#34D399" />
        </svg>
      }

      @case ('categories') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-cat" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="140" cy="196" rx="90" ry="11" fill="url(#sh-cat)" />
          <g transform="rotate(-24 134 114)">
            <polygon points="56,74 156,54 198,96 156,154 56,134" fill="#064E3B" opacity="0.4" transform="translate(7,7)" />
            <polygon points="54,72 154,54 132,104 54,132" fill="#10B981" stroke="rgba(255,255,255,0.22)" stroke-width="0.7" />
            <polygon points="54,72 154,54 114,84" fill="#6EE7B7" stroke="rgba(255,255,255,0.25)" stroke-width="0.7" />
            <polygon points="154,54 196,96 154,152 132,104" fill="#059669" stroke="rgba(255,255,255,0.2)" stroke-width="0.7" />
            <polygon points="54,132 132,104 154,152" fill="#047857" stroke="rgba(255,255,255,0.18)" stroke-width="0.7" />
            <circle cx="164" cy="96" r="10" fill="var(--bg)" stroke="#A7F3D0" stroke-width="3" />
            <path d="M172 96c28-14 48-28 54-52" stroke="#FB923C" stroke-width="3.5" stroke-linecap="round" />
            <rect x="74" y="88" width="44" height="7" rx="3.5" fill="#FFFFFF" opacity="0.9" />
            <rect x="74" y="103" width="30" height="7" rx="3.5" fill="#A7F3D0" opacity="0.85" />
          </g>
          <g transform="translate(184, 108)">
            <polygon points="32,0 32,32 0,32" fill="#FDBA74" />
            <polygon points="32,0 64,32 32,32" fill="#FB923C" />
            <polygon points="32,32 64,32 32,64" fill="#C2410C" />
            <polygon points="0,32 32,32 32,64" fill="#EA580C" />
            <polygon points="32,6 40,24 58,32 40,40 32,58 24,40 6,32 24,24" fill="#F97316" stroke="rgba(255,255,255,0.3)" stroke-width="0.7" />
            <polygon points="32,6 40,24 32,32 24,24" fill="#FDBA74" />
          </g>
          <polygon points="62,38 66,46 74,50 66,54 62,62 58,54 50,50 58,46" fill="#34D399" />
        </svg>
      }

      @case ('settlements') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-set" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="140" cy="196" rx="94" ry="11" fill="url(#sh-set)" />
          <polygon points="104,186 140,174 176,186 140,192" fill="#047857" />
          <polygon points="134,82 146,82 148,182 132,182" fill="#18221D" />
          <polygon points="140,82 146,82 148,182 140,182" fill="#2B3E35" />
          <polygon points="56,94 224,94 218,104 62,104" fill="#10B981" stroke="rgba(255,255,255,0.22)" stroke-width="0.7" />
          <polyline points="68,104 44,146 92,146 68,104" stroke="#078B61" stroke-width="2" fill="none" />
          <polygon points="36,146 100,146 84,164 52,164" fill="#34D399" stroke="rgba(255,255,255,0.22)" stroke-width="0.7" />
          <polygon points="68,146 100,146 84,164 68,164" fill="#059669" />
          <polyline points="212,104 188,146 236,146 212,104" stroke="#0D9488" stroke-width="2" fill="none" />
          <polygon points="180,146 244,146 228,164 196,164" fill="#5EEAD4" stroke="rgba(255,255,255,0.22)" stroke-width="0.7" />
          <polygon points="212,146 244,146 228,164 212,164" fill="#0D9488" />
          <polygon points="140,30 176,52 170,94 140,110 110,94 104,52" fill="#078B61" stroke="rgba(255,255,255,0.3)" stroke-width="0.9" />
          <polygon points="140,30 176,52 170,94 140,110" fill="#059669" />
          <polygon points="140,30 104,52 140,58" fill="#6EE7B7" opacity="0.75" />
          <path d="M124 72l11 11 22-24" stroke="#FFFFFF" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" />
          <polygon points="66,46 76,52 68,62" fill="#FB923C" />
          <polygon points="214,48 224,42 222,56" fill="#34D399" />
        </svg>
      }

      @case ('offline') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-off" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
            <linearGradient id="g-lens" x1="68" y1="42" x2="154" y2="128" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#D1FAE5" />
              <stop offset="100%" stop-color="#6EE7B7" stop-opacity="0.35" />
            </linearGradient>
          </defs>
          <ellipse cx="144" cy="196" rx="92" ry="11" fill="url(#sh-off)" />
          <polygon points="148,118 164,106 230,172 214,184" fill="var(--art-slate-side)" stroke="var(--art-slate-stroke)" stroke-width="0.9" />
          <polygon points="164,106 230,172 222,178 156,112" fill="var(--art-slate-top)" />
          <circle cx="222" cy="178" r="10" fill="#EA580C" />
          <polygon points="142,114 158,100 170,112 154,126" fill="#059669" />
          <polygon points="112,24 154,36 172,74 160,116 122,134 80,122 62,84 74,42" fill="#078B61" stroke="rgba(255,255,255,0.25)" stroke-width="0.9" />
          <polygon points="112,24 154,36 116,78 74,42" fill="#34D399" />
          <polygon points="154,36 172,74 160,116 122,134 116,78" fill="#047857" />
          <circle cx="116" cy="80" r="42" fill="var(--bg)" />
          <circle cx="116" cy="80" r="42" fill="url(#g-lens)" />
          <polygon points="84,64 112,42 128,46 92,82" fill="#FFFFFF" opacity="0.45" />
          <rect x="92" y="66" width="44" height="7" rx="3.5" fill="#078B61" />
          <rect x="92" y="80" width="32" height="7" rx="3.5" fill="#0D9488" />
          <polygon points="134,74 126,90 134,90 128,104 146,84 137,84" fill="#F97316" />
        </svg>
      }

      @case ('security') {
        <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-sec" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="140" cy="196" rx="90" ry="11" fill="url(#sh-sec)" />
          <polygon points="124,20 198,48 186,128 124,174 62,128 50,48" fill="#078B61" stroke="rgba(255,255,255,0.28)" stroke-width="0.9" />
          <polygon points="124,20 198,48 186,128 124,174" fill="#059669" />
          <polygon points="124,20 50,48 124,68" fill="#6EE7B7" opacity="0.65" />
          <polygon points="124,68 186,128 124,174" fill="#064E3B" opacity="0.5" />
          <path d="M106 86V70a18 18 0 0 1 36 0v16" stroke="#FFFFFF" stroke-width="7.5" stroke-linecap="round" />
          <rect x="96" y="84" width="56" height="46" rx="9" fill="#FFFFFF" />
          <circle cx="124" cy="103" r="6" fill="#078B61" />
          <rect x="121.5" y="105" width="5" height="11" rx="2.5" fill="#078B61" />
          <g transform="translate(172, 108)">
            <polygon points="0,8 48,8 66,26 66,76 0,76" fill="var(--art-slate-top)" stroke="var(--art-slate-stroke)" stroke-width="1.2" />
            <polygon points="48,8 66,26 48,26" fill="#34D399" />
            <rect x="9" y="18" width="38" height="15" rx="4" fill="#EA580C" />
            <path d="M21 23c-1.8-1-4-.3-4 2.5s2.2 3.5 4 2.5M29.8 23.2c-1-1-3.3-.8-3.3.7 0 1.4 3.5 1.3 3.5 3s-2.4 1.8-3.6.7M33 22.3l2.6 6.4 2.6-6.4" stroke="#FFFFFF" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none" />
            <rect x="9" y="42" width="46" height="5" rx="2.5" fill="#6EE7B7" opacity="0.88" />
            <rect x="9" y="53" width="38" height="5" rx="2.5" fill="#A7F3D0" opacity="0.62" />
            <rect x="9" y="64" width="28" height="5" rx="2.5" fill="#A7F3D0" opacity="0.42" />
          </g>
        </svg>
      }

      @case ('diamond') {
        <svg width="160" height="140" viewBox="0 0 180 150" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-dia" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="90" cy="136" rx="54" ry="7" fill="url(#sh-dia)" />
          <polygon points="44,24 136,24 160,54 90,126 20,54" fill="#078B61" stroke="rgba(255,255,255,0.28)" stroke-width="0.9" />
          <polygon points="58,24 122,24 114,48 66,48" fill="#A7F3D0" stroke="rgba(255,255,255,0.35)" stroke-width="0.7" />
          <polygon points="44,24 58,24 66,48 20,54" fill="#6EE7B7" stroke="rgba(255,255,255,0.3)" stroke-width="0.7" />
          <polygon points="122,24 136,24 160,54 114,48" fill="#10B981" stroke="rgba(255,255,255,0.3)" stroke-width="0.7" />
          <polygon points="66,48 90,54 114,48" fill="#D1FAE5" />
          <polygon points="20,54 66,48 90,126" fill="#0D9488" stroke="rgba(255,255,255,0.2)" stroke-width="0.7" />
          <polygon points="66,48 114,48 90,126" fill="#10B981" stroke="rgba(255,255,255,0.25)" stroke-width="0.7" />
          <polygon points="114,48 160,54 90,126" fill="#047857" stroke="rgba(255,255,255,0.2)" stroke-width="0.7" />
          <polygon points="36,12 39,19 46,22 39,25 36,32 33,25 26,22 33,19" fill="#34D399" />
          <polygon points="146,16 148,21 153,23 148,25 146,30 144,25 139,23 144,21" fill="#FB923C" />
        </svg>
      }

      @case ('megaphone') {
        <svg width="160" height="140" viewBox="0 0 180 150" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <radialGradient id="sh-meg" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--art-shadow-tint)" />
              <stop offset="100%" stop-color="transparent" />
            </radialGradient>
          </defs>
          <ellipse cx="90" cy="136" rx="54" ry="7" fill="url(#sh-meg)" />
          <g transform="rotate(-10 84 68)">
            <polygon points="44,72 60,72 68,108 50,110" fill="var(--art-slate-top)" stroke="var(--art-slate-stroke)" stroke-width="1" />
            <polygon points="28,48 44,44 44,76 28,72" fill="#0D9488" />
            <polygon points="44,44 108,20 108,60 44,60" fill="#34D399" stroke="rgba(255,255,255,0.28)" stroke-width="0.7" />
            <polygon points="44,60 108,60 108,100 44,76" fill="#059669" stroke="rgba(255,255,255,0.22)" stroke-width="0.7" />
            <ellipse cx="108" cy="60" rx="14" ry="40" fill="#0B3B2E" stroke="#6EE7B7" stroke-width="3" />
          </g>
          <circle cx="116" cy="84" r="30" fill="var(--bg)" stroke="#EA580C" stroke-width="7.5" />
          <circle cx="116" cy="84" r="30" fill="none" stroke="#FB923C" stroke-width="1.5" opacity="0.6" />
          <line x1="96" y1="64" x2="136" y2="104" stroke="#EA580C" stroke-width="7.5" stroke-linecap="round" />
        </svg>
      }
    }
  `,
})
export class ZigzagArtComponent {
  readonly kind = input.required<ZigzagArtKind>();
}
