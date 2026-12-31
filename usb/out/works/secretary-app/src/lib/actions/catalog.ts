/**
 * "Your actions": every step that only the owner can take, written for someone who has
 * never done it before. Each action says why it matters, gives numbered steps, links
 * straight to the right page, and offers copy buttons with values already filled in.
 *
 * Nothing here holds a secret. Values that depend on the deployment (the app's address,
 * the database id, the private calendar link) are filled in at display time.
 */

export type ActionArea = "setup" | "privacy" | "calendar" | "reminders" | "email" | "upgrade";

/** A value the user may need to paste somewhere, with a copy button. */
export interface CopyValue {
  label: string;
  /** May contain {appUrl}, {supabaseRef}, {feedUrl}. */
  template: string;
}

/** A link to the exact page where the user acts. */
export interface ActionLink {
  label: string;
  /** https only. May contain {supabaseRef}, {appUrl}. */
  href: string;
}

/** One step that waits on the owner. */
export interface ActionDef {
  key: string;
  area: ActionArea;
  title: string;
  /** One or two plain sentences: what it is and what it gets you. */
  why: string;
  /** About how long it takes. */
  minutes: number;
  required: boolean;
  steps: string[];
  links: ActionLink[];
  copy: CopyValue[];
  /** Where in this app the step happens, when it isn't on another site. */
  inApp?: { label: string; href: string };
  /** True when the app can tell by itself that it's done. */
  autoCheck?: "keyring" | "vault" | "loops" | "push" | "feed" | "contacts";
}

export const ACTIONS: readonly ActionDef[] = [
  {
    key: "create_passphrase",
    area: "privacy",
    title: "Choose your vault passphrase",
    why: "Your private details, money figures and documents are locked with a passphrase that only you know. Not even the app's database can read them.",
    minutes: 2,
    required: true,
    steps: [
      "Pick a short sentence you'll remember, at least 12 characters.",
      "Type it twice in the app.",
      "Write it down or save it in your password manager. If it's lost, the locked data can't be recovered by anyone.",
    ],
    links: [],
    copy: [],
    inApp: { label: "Set it up", href: "/onboarding?step=vault" },
    autoCheck: "keyring",
  },
  {
    key: "fill_vault",
    area: "privacy",
    title: "Add your details for automatic form filling",
    why: "Your name, address and the other details forms ask for, saved once, so the app can fill PDFs and Word files for you to check.",
    minutes: 5,
    required: false,
    steps: [
      "Open the vault.",
      "Fill in the details you want filled for you. Leave anything blank you'd rather type yourself.",
      "Sensitive details like ID numbers are hidden on screen and only filled when a form clearly asks for them.",
    ],
    links: [],
    copy: [],
    inApp: { label: "Open the vault", href: "/vault" },
    autoCheck: "vault",
  },
  {
    key: "choose_loops",
    area: "setup",
    title: "Choose which loops to start",
    why: "A loop is a short task that repeats, like checking grant portals on the 1st. Pick the ones that fit your life and the app schedules them.",
    minutes: 3,
    required: true,
    steps: [
      "Read what each loop does.",
      "Tap Start on the ones you want.",
      "You can pause or stop any loop later.",
    ],
    links: [],
    copy: [],
    inApp: { label: "Pick loops", href: "/loops" },
    autoCheck: "loops",
  },
  {
    key: "subscribe_calendar",
    area: "calendar",
    title: "Put your loops on Google Calendar",
    why: "Your private calendar link adds every loop, deadline and trial end date to Google Calendar, with alarms two days before, one day before and on the day.",
    minutes: 2,
    required: true,
    steps: [
      "In this app, open Calendar and tap Create my private link.",
      "Copy the link with the button below it.",
      "Open Google Calendar's Add from URL page with the button here, paste the link and tap Add calendar.",
      "Google refreshes subscribed calendars every few hours, so new loops can take a while to appear.",
    ],
    links: [{ label: "Open Google Calendar: Add from URL", href: "https://calendar.google.com/calendar/u/0/r/settings/addbyurl" }],
    copy: [{ label: "Your private calendar link", template: "{feedUrl}" }],
    inApp: { label: "Create my private link", href: "/calendar" },
    autoCheck: "feed",
  },
  {
    key: "enable_push",
    area: "reminders",
    title: "Turn on phone reminders",
    why: "Each morning at 9 the app can buzz your phone when something is due, even when the app is closed.",
    minutes: 1,
    required: false,
    steps: [
      "On Android, open the app in Chrome. On iPhone, first add it to your Home Screen from Safari's Share menu, then open it from there.",
      "Open Settings in the app and tap Turn on reminders.",
      "Allow notifications when your phone asks.",
      "Tap Send a test reminder to check it works.",
    ],
    links: [],
    copy: [],
    inApp: { label: "Open Settings", href: "/settings#reminders" },
    autoCheck: "push",
  },
  {
    key: "loop_contacts",
    area: "email",
    title: "Add contact addresses for email drafts",
    why: "Loops can prepare an email for you to read and send, like asking an insurer for a quote. A draft is only offered when you've given a real address, so nothing goes to a made-up one.",
    minutes: 3,
    required: false,
    steps: [
      "Open Loops and tap Edit on a loop.",
      "Paste the contact address you use for it, for example your insurer's quotes address.",
      "The draft opens in Gmail or your mail app. You read it and press Send yourself.",
    ],
    links: [],
    copy: [],
    inApp: { label: "Open Loops", href: "/loops" },
    autoCheck: "contacts",
  },
  {
    key: "supabase_redirects",
    area: "setup",
    title: "Allow password-reset emails to open this app",
    why: "When you reset your password, the email link has to come back to this app's address. This one-time setting tells your database it's allowed.",
    minutes: 2,
    required: false,
    steps: [
      "Open the URL settings page with the button below. Sign in to Supabase if it asks.",
      "Paste the first value into Site URL.",
      "Under Redirect URLs tap Add URL and paste the second value.",
      "Tap Save.",
    ],
    links: [{ label: "Open Supabase: URL settings", href: "https://supabase.com/dashboard/project/{supabaseRef}/auth/url-configuration" }],
    copy: [
      { label: "Site URL", template: "{appUrl}" },
      { label: "Redirect URL", template: "{appUrl}/auth/callback" },
    ],
  },
  {
    key: "install_app",
    area: "reminders",
    title: "Add the app to your Home Screen",
    why: "It then opens like a normal app, full screen, and reminders work more reliably.",
    minutes: 1,
    required: false,
    steps: [
      "Android (Chrome): tap the three-dot menu, then Add to Home screen or Install app.",
      "iPhone (Safari): tap Share, then Add to Home Screen.",
    ],
    links: [],
    copy: [{ label: "App address", template: "{appUrl}" }],
  },
  {
    key: "google_oauth_upgrade",
    area: "upgrade",
    title: "Optional later: two-way Google Calendar and Gmail",
    why: "Not needed now. Today the app adds events through your private calendar link and opens email drafts for you to send. A Google sign-in connection would let a future version also read your calendar and save drafts straight into Gmail.",
    minutes: 20,
    required: false,
    steps: [
      "Only do this if you want the upgrade: tell Claude and it will build the code first.",
      "Then create an OAuth client in Google Cloud (Web application) with the redirect address below.",
      "Paste the client ID and secret into the app's environment settings on Vercel as GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Never paste secrets into chat.",
    ],
    links: [
      { label: "Open Google Cloud: Credentials", href: "https://console.cloud.google.com/apis/credentials" },
      { label: "Open Google Cloud: OAuth consent screen", href: "https://console.cloud.google.com/apis/credentials/consent" },
    ],
    copy: [
      { label: "Authorized redirect URI", template: "{appUrl}/api/google/callback" },
      { label: "Environment variable names", template: "GOOGLE_CLIENT_ID\nGOOGLE_CLIENT_SECRET" },
    ],
  },
];

/** Values substituted into templates at display time. */
export interface ActionContext {
  appUrl: string;
  supabaseRef: string;
  feedUrl: string | null;
}

/** Fill {appUrl}, {supabaseRef} and {feedUrl}. Returns null when a needed value is missing. */
export function fillTemplate(template: string, ctx: ActionContext): string | null {
  let missing = false;
  const out = template.replace(/\{(appUrl|supabaseRef|feedUrl)\}/g, (_, k: keyof ActionContext) => {
    const v = ctx[k];
    if (!v) {
      missing = true;
      return "";
    }
    return String(v).replace(/\/+$/, "");
  });
  return missing ? null : out;
}

/** Supabase project ref from its API URL, or "" when it doesn't match. */
export function supabaseRefFromUrl(url: string | undefined): string {
  const m = /^https:\/\/([a-z0-9]{10,40})\.supabase\.co\/?$/.exec(url ?? "");
  return m ? m[1]! : "";
}

/** Required actions first, then by area order. */
export function orderedActions(defs: readonly ActionDef[] = ACTIONS): ActionDef[] {
  const areaOrder: ActionArea[] = ["privacy", "setup", "calendar", "reminders", "email", "upgrade"];
  return [...defs].sort(
    (a, b) => Number(b.required) - Number(a.required) || areaOrder.indexOf(a.area) - areaOrder.indexOf(b.area),
  );
}
