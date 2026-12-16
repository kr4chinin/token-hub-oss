export const ICONS = {
  claude: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--claude)" stroke-width="2.3" stroke-linecap="round">${Array.from({ length: 12 }, (_, i) => `<path d="M12 12V${i % 3 === 0 ? 3 : 2}" transform="rotate(${15 + i * 30} 12 12)"/>`).join("")}</svg>`,
  codex: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="var(--codex)" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="3" width="15" height="14" rx="5"/><path d="M7.8 7.5L10.3 10l-2.5 2.5M11.4 12.5h2.2" stroke-linecap="round"/></svg>`,
  antigravity: `<svg width="20" height="20" viewBox="0 0 24 24" fill="var(--antigravity)"><path d="M1 20C8 18 6 4 12 4s4 14 11 16c-7 1-8-8-11-8S8 21 1 20Z"/></svg>`,
  grok: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="var(--grok)" stroke-width="1.6" stroke-linecap="round"><circle cx="10" cy="10" r="6.2"/><path d="M4.6 15.4L15.4 4.6"/></svg>`,
  copilot: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--copilot)" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="15" rx="6"/><path d="M3 12h18M8 15v2m8-2v2M12 5v7M1 12v4m22-4v4"/></svg>`,
  cursor: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--cursor)" stroke-width="1.8" stroke-linejoin="round"><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/><path fill="var(--cursor)" d="M12 12 3 7h18Z"/></svg>`,
};
