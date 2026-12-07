import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-mountain-horizon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (variant() === 'hero') {
      <div class="mountain-horizon" aria-hidden="true">
        <svg
          class="mountain-svg"
          viewBox="0 0 1440 165"
          preserveAspectRatio="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <!-- Distant Misty Back Range -->
          <polygon points="0,165 90,74 195,126 310,62 430,132 545,48 670,118 795,38 920,122 1040,56 1165,124 1290,46 1440,104 1440,165" fill="var(--mtn-mist-a)" />
          <polygon points="310,62 430,132 545,48 595,165 250,165" fill="var(--mtn-mist-b)" />
          <polygon points="920,122 1040,56 1165,124 1120,165 880,165" fill="var(--mtn-mist-b)" />

          <!-- Foreground Sculpted Crystal Peaks -->
          <polygon points="0,165 0,118 118,56 156,165" fill="#23372E" />
          <polygon points="118,56 156,165 248,165" fill="#131E19" />
          <polygon points="164,165 268,94 318,165" fill="#10B981" />
          <polygon points="268,94 318,165 398,165" fill="#047857" />

          <polygon points="310,165 462,32 486,165" fill="#34D399" />
          <polygon points="462,32 486,165 628,165" fill="#059669" />
          <polygon points="462,32 628,165 552,84" fill="#065F46" />

          <polygon points="562,165 668,72 695,165" fill="#2DD4BF" />
          <polygon points="668,72 695,165 786,165" fill="#0F766E" />

          <polygon points="712,165 862,22 882,165" fill="#FB923C" />
          <polygon points="862,22 882,165 1018,165" fill="#C2410C" />
          <polygon points="862,22 1018,165 954,88" fill="#EA580C" />

          <polygon points="930,165 1068,70 1094,165" fill="#10B981" />
          <polygon points="1068,70 1094,165 1196,165" fill="#064E3B" />

          <polygon points="1124,165 1252,36 1272,165" fill="#273D33" />
          <polygon points="1252,36 1272,165 1384,165" fill="#14201A" />
          <polygon points="1252,36 1440,86 1384,165" fill="#0D9488" />
          <polygon points="1384,165 1440,86 1440,165" fill="#047857" />

          <polyline
            points="0,118 118,56 268,94 462,32 552,84 668,72 862,22 954,88 1068,70 1252,36 1440,86"
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            stroke-width="1.2"
          />
        </svg>

        <svg
          class="mountain-reflection"
          viewBox="0 0 1440 165"
          preserveAspectRatio="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <polygon points="0,165 0,118 118,56 156,165" fill="#23372E" />
          <polygon points="118,56 156,165 248,165" fill="#131E19" />
          <polygon points="164,165 268,94 318,165" fill="#10B981" />
          <polygon points="268,94 318,165 398,165" fill="#047857" />
          <polygon points="310,165 462,32 486,165" fill="#34D399" />
          <polygon points="462,32 486,165 628,165" fill="#059669" />
          <polygon points="562,165 668,72 695,165" fill="#2DD4BF" />
          <polygon points="668,72 695,165 786,165" fill="#0F766E" />
          <polygon points="712,165 862,22 882,165" fill="#FB923C" />
          <polygon points="862,22 882,165 1018,165" fill="#C2410C" />
          <polygon points="930,165 1068,70 1094,165" fill="#10B981" />
          <polygon points="1068,70 1094,165 1196,165" fill="#064E3B" />
          <polygon points="1124,165 1252,36 1272,165" fill="#273D33" />
          <polygon points="1252,36 1272,165 1384,165" fill="#14201A" />
          <polygon points="1252,36 1440,86 1384,165" fill="#0D9488" />
        </svg>
      </div>
    } @else {
      <div class="footer-mountains" aria-hidden="true">
        <svg
          class="mountain-svg"
          viewBox="0 0 1440 124"
          preserveAspectRatio="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <polygon points="0,124 90,56 195,94 310,46 430,98 545,36 670,88 795,28 920,92 1040,42 1165,94 1290,34 1440,78 1440,124" fill="var(--mtn-mist-a)" />
          <polygon points="0,124 0,88 118,42 156,124" fill="#23372E" />
          <polygon points="118,42 156,124 248,124" fill="#131E19" />
          <polygon points="164,124 268,70 318,124" fill="#10B981" />
          <polygon points="268,70 318,124 398,124" fill="#047857" />
          <polygon points="310,124 462,24 486,124" fill="#34D399" />
          <polygon points="462,24 486,124 628,124" fill="#059669" />
          <polygon points="462,24 628,124 552,62" fill="#065F46" />
          <polygon points="562,124 668,54 695,124" fill="#2DD4BF" />
          <polygon points="668,54 695,124 786,124" fill="#0F766E" />
          <polygon points="712,124 862,16 882,124" fill="#FB923C" />
          <polygon points="862,16 882,124 1018,124" fill="#C2410C" />
          <polygon points="862,16 1018,124 954,66" fill="#EA580C" />
          <polygon points="930,124 1068,52 1094,124" fill="#10B981" />
          <polygon points="1068,52 1094,124 1196,124" fill="#064E3B" />
          <polygon points="1124,124 1252,26 1272,124" fill="#273D33" />
          <polygon points="1252,26 1272,124 1384,124" fill="#14201A" />
          <polygon points="1252,26 1440,64 1384,124" fill="#0D9488" />
          <polygon points="1384,124 1440,64 1440,124" fill="#047857" />
        </svg>
      </div>
    }
  `,
})
export class MountainHorizonComponent {
  readonly variant = input<'hero' | 'footer'>('hero');
}
