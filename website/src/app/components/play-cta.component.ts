import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { SITE_CONFIG } from '../data/site.config';

@Component({
  selector: 'app-play-cta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a
      [href]="playStoreUrl"
      target="_blank"
      rel="noopener noreferrer"
      [attr.aria-label]="ariaLabel()"
      [class]="buttonClasses()"
    >
      <svg
        class="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <path
          d="M3.609 1.814L13.792 12 3.61 22.186a1.57 1.57 0 0 1-.61-1.242V3.056c0-.49.224-.953.609-1.242zm11.243 11.245l2.585 2.585-10.97 6.329 8.385-8.914zm3.516-2.03l2.97 1.714c.882.509.882 1.784 0 2.293l-2.97 1.714-2.852-2.853 2.852-2.868zM6.467 2.027l10.97 6.329-2.585 2.585-8.385-8.914z"
        />
      </svg>
      <span class="flex flex-col text-left leading-tight">
        <span class="text-[10px] font-medium tracking-wide uppercase opacity-85">
          {{ sublabel() }}
        </span>
        <span class="text-sm font-bold tracking-tight">
          {{ label() }}
        </span>
      </span>
    </a>
  `,
})
export class PlayCtaComponent {
  readonly playStoreUrl = SITE_CONFIG.playStoreUrl;
  readonly label = input('Google Play');
  readonly sublabel = input('Download on');
  readonly ariaLabel = input('Download Tapit – Split Expenses free on Google Play');
  readonly variant = input<'primary' | 'dark' | 'white'>('primary');
  readonly fullWidth = input(false);

  buttonClasses(): string {
    const base =
      'inline-flex items-center justify-center gap-3 rounded-xl px-5 py-3 transition-all duration-150 active:scale-[0.99]';
    const width = this.fullWidth() ? 'w-full' : '';

    switch (this.variant()) {
      case 'dark':
        return `${base} ${width} bg-slate-900 text-white shadow-sm hover:bg-slate-800`;
      case 'white':
        return `${base} ${width} bg-white text-slate-900 shadow-sm ring-1 ring-white/25 hover:bg-blue-50`;
      default:
        return `${base} ${width} bg-blue-600 text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700`;
    }
  }
}
