import base from './playwright.config.js';
const projects = base.projects.filter((p) => p.name === 'chromium').map((p) => ({ ...p, use: { ...p.use, launchOptions: { executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] } } }));
export default { ...base, workers: 1, projects };
