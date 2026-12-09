/**
 * The services the suite connects to, as listed in the specification
 * (section 12.1). Pure data: what each is for, how it connects, and whether
 * it can be connected in this build or arrives with a later milestone.
 */

export type IntegrationKey = (typeof INTEGRATIONS)[number]["key"];

export type IntegrationInfo = {
  key: string;
  name: string;
  group: "Core" | "Email and messaging" | "Social and content" | "Payments and accounting" | "Reporting and data" | "Import";
  does: string;
  method: string;
  /**
   * key: connected here with an API key, stored encrypted.
   * server: set up on the server; shown here, changed there.
   * api: connects through the suite's own API and webhooks.
   * later: arrives with the milestone named in `arrives`.
   */
  how: "key" | "server" | "api" | "later";
  arrives?: string;
};

export const INTEGRATIONS = [
  { key: "resend", name: "Email delivery (Resend)", group: "Core", does: "Sends every email the suite writes: invites, notifications, documents, automation emails.", method: "API key and webhooks", how: "key" },
  { key: "storage", name: "File storage", group: "Core", does: "Keeps uploaded files and nightly backups in a private S3-compatible bucket.", method: "Server settings", how: "server" },
  { key: "suite_api", name: "n8n or Zapier", group: "Core", does: "Anything not built in: connect through the suite's API, outgoing webhooks and incoming webhooks.", method: "Suite API and webhooks", how: "api" },
  { key: "google_workspace", name: "Google Workspace", group: "Email and messaging", does: "Sign-in, 1:1 email sync, calendar sync, Meet links, Drive folders. Drive folder links on clients and projects work today.", method: "OAuth", how: "later", arrives: "Milestone 12, CRM complete (email sync); calendar with the modules that book meetings" },
  { key: "cold_email", name: "Cold-email mailboxes", group: "Email and messaging", does: "Outreach sequences from dedicated mailboxes.", method: "SMTP/IMAP or Google OAuth", how: "later", arrives: "Milestones 12 to 15, outreach engine" },
  { key: "twilio", name: "Twilio or Telnyx", group: "Email and messaging", does: "SMS, voice, numbers and A2P registration.", method: "API and webhooks", how: "later", arrives: "Milestones 12 to 15, marketing automation" },
  { key: "whatsapp", name: "WhatsApp Business Cloud API", group: "Email and messaging", does: "WhatsApp inbox and message templates.", method: "Meta app", how: "later", arrives: "Milestones 12 to 15, WhatsApp and Meta inbox" },
  { key: "meta_graph", name: "Meta Graph API", group: "Social and content", does: "Facebook and Instagram posting, direct messages and comments.", method: "Meta app (review)", how: "later", arrives: "Milestones 12 to 15, social planner" },
  { key: "linkedin", name: "LinkedIn", group: "Social and content", does: "Posting to a profile and a page.", method: "LinkedIn app (approval)", how: "later", arrives: "Milestones 12 to 15, social planner" },
  { key: "google_business", name: "Google Business Profile", group: "Social and content", does: "Posts, reviews and messages.", method: "OAuth", how: "later", arrives: "Milestones 12 to 15, social planner" },
  { key: "tiktok_youtube", name: "TikTok and YouTube", group: "Social and content", does: "Posting.", method: "OAuth", how: "later", arrives: "After the social planner" },
  { key: "ayrshare", name: "Ayrshare (optional)", group: "Social and content", does: "One API for social posting, instead of an app with each network.", method: "API key", how: "later", arrives: "Milestones 12 to 15, social planner" },
  { key: "canva", name: "Canva Connect", group: "Social and content", does: "Imports designs into the content library.", method: "OAuth", how: "later", arrives: "Milestones 12 to 15, social planner" },
  { key: "loom_figma", name: "Loom and Figma", group: "Social and content", does: "Link previews and embeds.", method: "oEmbed", how: "later", arrives: "With the modules that show links" },
  { key: "stripe", name: "Stripe", group: "Payments and accounting", does: "Card payments, saved cards and payment links on invoices.", method: "API and webhooks", how: "later", arrives: "Milestone 10, Finance complete" },
  { key: "paypal", name: "PayPal (optional)", group: "Payments and accounting", does: "Payments.", method: "API", how: "later", arrives: "Milestone 10, Finance complete" },
  { key: "quickbooks", name: "QuickBooks Online", group: "Payments and accounting", does: "Accounting sync for each legal entity.", method: "OAuth", how: "later", arrives: "Milestone 10, Finance complete" },
  { key: "google_reporting", name: "GA4, Search Console and Google Ads", group: "Reporting and data", does: "Client reports and dashboards.", method: "OAuth", how: "later", arrives: "Milestone 11, Accounts and client success" },
  { key: "meta_ads", name: "Meta Ads", group: "Reporting and data", does: "Client reports.", method: "OAuth", how: "later", arrives: "Milestone 11, Accounts and client success" },
  { key: "seo_data", name: "OpenSEO or Semrush", group: "Reporting and data", does: "Rankings and audits for reports.", method: "API key", how: "later", arrives: "Milestone 11, Accounts and client success" },
  { key: "apollo", name: "Apollo", group: "Reporting and data", does: "Prospect data and enrichment.", method: "API key", how: "later", arrives: "Milestones 12 to 15, outreach engine" },
  { key: "maps_leads", name: "Outscraper or Apify", group: "Reporting and data", does: "Lead lists from Google Maps.", method: "API key", how: "later", arrives: "Milestones 12 to 15, outreach engine" },
  { key: "email_verify", name: "NeverBounce or ZeroBounce", group: "Reporting and data", does: "Checks email addresses before outreach.", method: "API key", how: "later", arrives: "Milestones 12 to 15, outreach engine" },
  { key: "claude_api", name: "Claude API (Anthropic)", group: "Reporting and data", does: "The AI assistant and AI steps in automations.", method: "API key", how: "later", arrives: "Milestone 17, Dashboards and AI" },
  { key: "imports", name: "ClickUp, Slack and GoHighLevel", group: "Import", does: "One-time imports of what is in those tools today.", method: "Export files or API", how: "later", arrives: "Milestone 7 (ClickUp), 9 (Slack) and 12 (GoHighLevel)" },
] as const satisfies readonly IntegrationInfo[];

export const INTEGRATION_GROUPS = ["Core", "Email and messaging", "Social and content", "Payments and accounting", "Reporting and data", "Import"] as const;

export const integrationInfo = (key: string): IntegrationInfo | undefined => INTEGRATIONS.find((i) => i.key === key);

/** What to show for a stored key: enough to recognise it, never enough to use it. */
export function keyLabel(key: string): string {
  const clean = key.trim();
  return clean.length <= 8 ? "••••" : `${clean.slice(0, 3)}…${clean.slice(-4)}`;
}

/** Whether a string could be a Resend API key. Their keys start with "re_". */
export const looksLikeResendKey = (key: string): boolean => /^re_[A-Za-z0-9_-]{8,200}$/.test(key.trim());
