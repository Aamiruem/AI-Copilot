// How to get each platform's token, step by step, and a check that catches a password (or other wrong value) typed
// into a token field before it is sent anywhere.

/** [step text, optional link] per platform. Links go to the platform's own developer tools. */
export const SETUP_STEPS = {
  bluesky: [
    ['In Bluesky open Settings › Privacy and security › App passwords.', 'https://bsky.app/settings/app-passwords'],
    ['Add an app password, name it “Autopilot” and copy it. It looks like xxxx-xxxx-xxxx-xxxx.'],
    ['Enter your handle (for example name.bsky.social) and that app password here, never your main password.'],
  ],
  linkedin: [
    [
      'Create an app in the LinkedIn developer portal (it asks for a LinkedIn company page to link to).',
      'https://www.linkedin.com/developers/apps/new',
    ],
    ['In the app’s Products tab add “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”.'],
    [
      'Open the OAuth token generator, pick your app, tick openid, profile and w_member_social, sign in and copy the access token.',
      'https://www.linkedin.com/developers/tools/oauth/token-generator',
    ],
    ['Paste that token here. It is a long code (hundreds of characters) and lasts 60 days, then use “New token”.'],
  ],
  facebook: [
    ['Create a Business app in Meta for Developers.', 'https://developers.facebook.com/apps'],
    [
      'Open Graph API Explorer, pick your app, add pages_show_list, pages_manage_posts and pages_read_engagement, then Generate Access Token and select your Page.',
      'https://developers.facebook.com/tools/explorer/',
    ],
    [
      'That token stops after an hour or two. Paste it into the Access Token Debugger, press Extend Access Token and copy the long one.',
      'https://developers.facebook.com/tools/debug/accesstoken/',
    ],
    ['Paste it here. Autopilot finds your Page and its posting token; enter a Page ID only if you have several Pages.'],
  ],
  instagram: [
    ['Your Instagram account must be professional (Business or Creator) and linked to a Facebook Page.'],
    [
      'In Graph API Explorer add instagram_basic, instagram_content_publish and pages_show_list, then Generate Access Token.',
      'https://developers.facebook.com/tools/explorer/',
    ],
    [
      'That token stops after an hour or two. Paste it into the Access Token Debugger, press Extend Access Token and copy the long one (about 60 days).',
      'https://developers.facebook.com/tools/debug/accesstoken/',
    ],
    ['Paste it here. Autopilot finds the account ID; enter it only if you have several Instagram accounts.'],
  ],
  threads: [
    ['Create a Meta app with the Threads use case.', 'https://developers.facebook.com/apps'],
    ['Add yourself as a Threads tester, then accept the invite in Threads › Settings › Account › Website permissions.'],
    ['Generate a user token with threads_basic and threads_content_publish in the app’s Threads settings.'],
    ['Paste it here. Autopilot finds your Threads user ID.'],
  ],
  x: [
    ['Create a project and app in the X developer portal.', 'https://developer.x.com/en/portal/dashboard'],
    ['Under User authentication settings turn on OAuth 2.0 with Read and write permission.'],
    ['Get an OAuth 2.0 user access token with the scopes listed above and paste it here.'],
    ['X limits posting on its free API plan, so check your plan if posts are refused.'],
  ],
  pinterest: [
    ['Create an app in the Pinterest developer portal.', 'https://developers.pinterest.com/apps/'],
    ['Generate an access token with pins:write, boards:read and user_accounts:read.'],
    [
      'With one board, leave the board ID empty. With several, press Connect and Autopilot lists their IDs to choose from.',
    ],
  ],
}

SETUP_STEPS.youtube = [
  [
    'In Google Cloud create a project and turn on the YouTube Data API v3.',
    'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
  ],
  [
    'Set up the OAuth consent screen, then publish the app (“In production”). While it is in “Testing”, Google ends the refresh token after 7 days.',
    'https://console.cloud.google.com/auth/audience',
  ],
  [
    'Create an OAuth client of type “Web application” with the redirect address https://developers.google.com/oauthplayground and copy its client ID and secret.',
    'https://console.cloud.google.com/auth/clients',
  ],
  [
    'In the OAuth Playground open the settings, tick “Use your own OAuth credentials” and enter both. Authorize the scope https://www.googleapis.com/auth/youtube with your channel’s account, then exchange the code and copy the refresh token.',
    'https://developers.google.com/oauthplayground/',
  ],
  ['Until Google has audited the project, YouTube may keep videos uploaded through it private.'],
]
SETUP_STEPS.telegram = [
  ['In Telegram open @BotFather, send /newbot and copy the token it gives you.', 'https://t.me/BotFather'],
  ['Add the bot to your channel as an administrator that may post messages.'],
  ['Enter the channel username, for example @mychannel.'],
]

const ID_KEYS = new Set(['page_id', 'ig_user_id', 'threads_user_id', 'board_id', 'organization_id'])

/** A plain-language problem with one field's value, or '' when it looks right. Empty optional fields are fine. */
export function fieldProblem(key, value) {
  const v = (value || '').trim()
  if (!v) return ''
  if (key === 'app_password')
    return /^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i.test(v)
      ? ''
      : 'Use an app password from Bluesky settings (it looks like xxxx-xxxx-xxxx-xxxx), not your main password.'
  if (key.endsWith('token'))
    return v.length < 40 || /\s|@/.test(v)
      ? 'This is not an access token. Tokens are long codes (usually 100+ characters) made with the developer tool in the steps below. Never enter your account password here.'
      : ''
  if (key === 'client_id')
    return v.endsWith('.apps.googleusercontent.com')
      ? ''
      : 'A Google client ID ends in .apps.googleusercontent.com. Never enter your email address or password here.'
  if (key === 'client_secret')
    return v.length < 20 || /\s|@/.test(v)
      ? 'This is not a client secret. Copy it from the OAuth client in Google Cloud, never your password.'
      : ''
  if (ID_KEYS.has(key)) return /^\d+$/.test(v) ? '' : 'This should be a number (the ID only, not a name or a link).'
  return ''
}
