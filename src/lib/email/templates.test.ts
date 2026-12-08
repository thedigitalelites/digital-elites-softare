import { describe, expect, it } from "vitest";
import { appLink, digestEmail, escapeHtml, inviteEmail, layout, notificationEmail, passwordResetEmail, safeUrl, testEmail, type EmailBrand } from "./templates";

const brand: EmailBrand = {
  name: "The Digital Elites",
  color: "#04EA86",
  logoUrl: "https://suite.example.com/logo.png",
  address: "12 Example Street\nSuite 4, Lahore",
  appUrl: "https://suite.example.com",
};

describe("escaping and links", () => {
  it("escapes everything that could become markup", () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe("&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  });

  it("only ever links to http and https addresses", () => {
    expect(safeUrl("https://suite.example.com/invite/abc", "#")).toBe("https://suite.example.com/invite/abc");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.test", "https://a.test/\"onmouseover=", "https://a.test/ b", ""]) expect(safeUrl(bad, "https://safe.test")).toBe("https://safe.test");
  });

  it("builds absolute links only for paths inside the app", () => {
    expect(appLink("https://suite.example.com/", "/inbox")).toBe("https://suite.example.com/inbox");
    expect(appLink("https://suite.example.com", "//evil.test/x")).toBe("https://suite.example.com/");
    expect(appLink("https://suite.example.com", "https://evil.test")).toBe("https://suite.example.com/");
  });
});

describe("the shared layout", () => {
  it("carries the logo, the brand colour and the address in the footer", () => {
    const { html, text } = layout(brand, { title: "Hello", preheader: "Hi", paragraphs: ["One."], button: { label: "Go", url: "https://suite.example.com/x" } });
    expect(html).toContain(`<img src="https://suite.example.com/logo.png" alt="The Digital Elites"`);
    expect(html).toContain("#04EA86");
    expect(html).toContain("The Digital Elites, 12 Example Street, Suite 4, Lahore");
    expect(text).toContain("The Digital Elites, 12 Example Street, Suite 4, Lahore");
    expect(text).toContain("Go: https://suite.example.com/x");
  });

  it("falls back to the name when the logo is not an https address", () => {
    for (const logoUrl of [null, "http://suite.example.com/logo.png", "/logo.png", 'https://x.test/a.png" onerror="alert(1)']) {
      const { html } = layout({ ...brand, logoUrl }, { title: "Hello", preheader: "", paragraphs: [] });
      expect(html).not.toContain("<img");
      expect(html).toContain(">The Digital Elites</span>");
    }
  });

  it("falls back to the default green when the stored colour is not a colour", () => {
    const { html } = layout({ ...brand, color: "red;background:url(https://evil.test)" }, { title: "Hello", preheader: "", paragraphs: [], button: { label: "Go", url: "https://suite.example.com" } });
    expect(html).not.toContain("evil.test");
    expect(html).toContain("#04EA86");
  });

  it("escapes names and titles that contain markup", () => {
    const { html } = layout({ ...brand, name: "A&B <Studio>" }, { title: `<script>alert("x")</script>`, preheader: "<b>", paragraphs: ["<img src=x onerror=alert(1)>"] });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A&amp;B &lt;Studio&gt;");
  });

  it("replaces a button link that is not a web address with the app's home", () => {
    const { html, text } = layout(brand, { title: "T", preheader: "", paragraphs: [], button: { label: "Go", url: "javascript:alert(1)" } });
    expect(html).not.toContain("javascript:");
    expect(text).not.toContain("javascript:");
    expect(html).toContain(`href="https://suite.example.com"`);
  });
});

describe("each message", () => {
  it("invites a team member with the role, the link and the expiry", () => {
    const mail = inviteEmail(brand, { name: "Aisha", inviterName: "Omer", roleName: "Delivery member", link: "https://suite.example.com/invite/tok", hours: 72, portal: false });
    expect(mail.subject).toBe("Omer invited you to The Digital Elites");
    expect(mail.html).toContain(`href="https://suite.example.com/invite/tok"`);
    expect(mail.text).toContain("https://suite.example.com/invite/tok");
    expect(mail.text).toContain("as Delivery member");
    expect(mail.text).toContain("expires in 72 hours");
  });

  it("invites a client user to the portal without naming an internal role", () => {
    const mail = inviteEmail(brand, { name: "Hannah", inviterName: "Omer", roleName: "Client admin", link: "https://suite.example.com/invite/tok", hours: 72, portal: true });
    expect(mail.text).toContain("client portal");
    expect(mail.text).not.toContain("Client admin");
  });

  it("escapes the inviter's and invitee's names", () => {
    const mail = inviteEmail(brand, { name: "<b>Bob</b>", inviterName: `Eve"><script>`, roleName: "Admin", link: "https://suite.example.com/invite/tok", hours: 72, portal: false });
    expect(mail.html).not.toContain("<b>Bob</b>");
    expect(mail.html).not.toContain("<script>");
  });

  it("sends a reset link that says when it expires", () => {
    const mail = passwordResetEmail(brand, { name: "Priya", link: "https://suite.example.com/reset/tok", minutes: 60 });
    expect(mail.subject).toBe("Reset your The Digital Elites password");
    expect(mail.text).toContain("https://suite.example.com/reset/tok");
    expect(mail.text).toContain("60 minutes");
    expect(mail.text).toContain("If you did not ask for it");
  });

  it("sends a notification with a link and the reason it was sent", () => {
    const mail = notificationEmail(brand, { name: "Tomas", title: "Priya assigned you: Homepage copy", link: "https://suite.example.com/projects/1?task=2", eventLabel: "Assigned to me" });
    expect(mail.subject).toBe("Priya assigned you: Homepage copy");
    expect(mail.html).toContain("https://suite.example.com/projects/1?task=2");
    expect(mail.text).toContain("Assigned to me");
    expect(mail.text).toContain("Account, Notifications");
  });

  it("lists the day's updates in the digest, and says when there are more", () => {
    const items = Array.from({ length: 33 }, (_, i) => ({ title: `Update ${i + 1}`, link: `https://suite.example.com/n/${i + 1}` }));
    const mail = digestEmail(brand, { name: "Aisha", date: "8 Dec 2026", items, inboxLink: "https://suite.example.com/inbox" });
    expect(mail.subject).toBe("The Digital Elites: 33 updates for 8 Dec 2026");
    expect(mail.text).toContain("- Update 1: https://suite.example.com/n/1");
    expect(mail.text).toContain("Update 30");
    expect(mail.text).not.toContain("Update 31:");
    expect(mail.text).toContain("And 3 more in your inbox.");
    const one = digestEmail(brand, { name: "Aisha", date: "8 Dec 2026", items: items.slice(0, 1), inboxLink: "https://suite.example.com/inbox" });
    expect(one.subject).toBe("The Digital Elites: 1 update for 8 Dec 2026");
  });

  it("has a test message", () => {
    const mail = testEmail(brand, { name: "Omer", senderName: "Omer" });
    expect(mail.subject).toBe("Test email from The Digital Elites");
    expect(mail.html).toContain("Email is working");
  });
});
