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
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="shrink-0">
        <path d="M3.6 2.3a1.4 1.4 0 0 0-.6 1.16v17.08c0 .5.23.93.6 1.16l.1.06 9.57-9.57v-.22L3.7 2.24l-.1.06z" fill="#32BBFF" />
        <path d="M16.37 15.07l-3.19-3.19v-.22l3.19-3.19.07.04 3.78 2.15c1.08.61 1.08 1.61 0 2.22l-3.78 2.15-.07.04z" fill="#FFCE00" />
        <path d="M13.1 11.99L4.16 20.93c.33.19.77.17 1.25-.1l8.78-4.99-1.09-3.85z" fill="#F04A49" />
        <path d="M13.1 11.56l1.09-3.85L5.41 2.72c-.48-.27-.92-.29-1.25-.1l8.94 8.94z" fill="#32DE84" />
      </svg>
      <span class="flex flex-col text-left leading-tight">
        <span class="text-[10px] font-semibold tracking-wider uppercase opacity-85">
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
  readonly sublabel = input('Get it on');
  readonly ariaLabel = input('Download Tapit – Split Expenses free on Google Play');
  readonly variant = input<'primary' | 'dark' | 'gradient'>('primary');
  readonly fullWidth = input(false);

  buttonClasses(): string {
    const width = this.fullWidth() ? 'w-full justify-center' : '';
    switch (this.variant()) {
      case 'dark':
        return `google-play-badge ${width}`;
      case 'gradient':
        return `btn-tactile btn-hero-cta ${width}`;
      default:
        return `btn-tactile ${width}`;
    }
  }
}
