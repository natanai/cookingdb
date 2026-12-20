import fs from 'node:fs';
import path from 'node:path';

const NAV_ITEMS = [
  { key: 'home', href: 'index.html', label: 'Cookbook', icon: 'book', iconOnlyWide: true },
  { key: 'add', href: 'add.html', label: 'Add recipe', icon: 'plus', emphasis: true },
  { key: 'planner', href: 'planner.html', label: 'Meal prep planner', icon: 'calendar' },
  { key: 'bread', href: 'bread-maker.html', label: 'Bread maker', icon: 'bread', iconOnlyWide: true },
];

const ICONS = {
  book: '<path d="M4 5.5c2.7-.8 5.3-.4 8 1.2v12c-2.7-1.6-5.3-2-8-1.2z"/><path d="M20 5.5c-2.7-.8-5.3-.4-8 1.2v12c2.7-1.6 5.3-2 8-1.2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14" rx="1.5"/><path d="M8 3.5v4M16 3.5v4M4 10h16M8 14h3M13 14h3"/>',
  bread: '<path d="M5.2 18.5h13.6c.7 0 1.2-.5 1.2-1.2v-6.1c0-3.2-2.6-5.7-5.7-5.7h-4.6C6.6 5.5 4 8 4 11.2v6.1c0 .7.5 1.2 1.2 1.2Z"/><path d="M8 9.5c1.2.7 2.2 1.7 2.8 3M12 8.2c1.2.7 2.2 1.7 2.8 3"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 13.3a7.8 7.8 0 0 0 0-2.6l2-1.5-2-3.4-2.4 1a8 8 0 0 0-2.2-1.3L14.5 3h-5l-.3 2.5A8 8 0 0 0 7 6.8l-2.4-1-2 3.4 2 1.5a7.8 7.8 0 0 0 0 2.6l-2 1.5 2 3.4 2.4-1a8 8 0 0 0 2.2 1.3l.3 2.5h5l.3-2.5a8 8 0 0 0 2.2-1.3l2.4 1 2-3.4z"/>',
};

// Static markup keeps every icon available before any module or recipe data arrives.
function icon(name) {
  return `<svg class="site-nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

export function navigationMarkup(page) {
  const links = NAV_ITEMS.map(({ key, href, label, icon: glyph, emphasis, iconOnlyWide }) => {
    const current = key === page;
    const classes = ['site-nav-item', emphasis && 'site-nav-item--emphasis',
      iconOnlyWide && 'site-nav-item--icon-only-wide', current && 'is-current'].filter(Boolean).join(' ');
    return `        <a class="${classes}" data-site-nav-key="${key}" href="${href}" aria-label="${label}" title="${label}"${current ? ' aria-current="page"' : ''}>
          ${icon(glyph)}<span class="site-nav-label" data-compact-hidden="true">${label}</span>
        </a>`;
  });
  const admin = page === 'admin';
  return `<nav class="nav-links" data-site-nav aria-label="Primary">
${links.join('\n')}
        <details class="site-nav-admin${admin ? ' is-current' : ''}">
          <summary class="site-nav-item site-nav-admin-toggle" aria-label="Admin" title="Admin">${icon('gear')}</summary>
          <div class="site-nav-admin-menu">
            <a id="admin-inbox-link" href="admin.html"${admin ? ' aria-current="page"' : ''}>Recipe inbox</a>
          </div>
        </details>
      </nav>`;
}

export function writeNavigation(docs) {
  for (const file of fs.readdirSync(docs).filter(name => name.endsWith('.html'))) {
    const location = path.join(docs, file);
    const html = fs.readFileSync(location, 'utf8');
    const page = html.match(/data-site-page="([^"]+)"/)?.[1];
    const slot = /<nav\b[^>]*\bdata-site-nav\b[^>]*>[\s\S]*?<\/nav>/;
    if (!page || !slot.test(html)) throw new Error(`Missing page or navigation slot in ${file}`);
    const output = html.replace(slot, () => navigationMarkup(page));
    if (output !== html) fs.writeFileSync(location, output);
  }
}
