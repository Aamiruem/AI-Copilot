# Alexa assistant

Autopilot provides two distinct interfaces:

- The **ALEXA** button opens the in-app voice assistant. It uses the existing Autopilot/JARVIS skills and app actions; microphone capture starts only when the user presses the microphone button.
- The **Autopilot Assistant** Echo Skill is a separate Amazon Alexa integration. It answers through the linked user's Autopilot account. Echo devices cannot open desktop apps, navigate the Autopilot UI, or perform computer-local actions; the Skill tells the user when an action needs the app.

## Enable the Echo Skill

The Skill endpoint is `https://<PUBLIC_API_URL>/api/alexa/skill`. It requires HTTPS, Amazon's signed request headers, a configured Skill ID, Google account linking, and a public backend.

1. Configure Google Sign-In for Autopilot (`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`) and confirm the user's Autopilot account is linked to that Google account.
2. Create a **Custom Skill** in the Alexa Developer Console. Use the interaction model in `backend/alexa/interactionModels/custom/en-US.json` and/or `en-IN.json`.
3. Configure the Skill endpoint as `https://<PUBLIC_API_URL>/api/alexa/skill`.
4. Configure account linking with Google's OAuth endpoints:
   - Authorization URI: `https://accounts.google.com/o/oauth2/v2/auth`
   - Access Token URI: `https://oauth2.googleapis.com/token`
   - Client ID / secret: the same Google OAuth web client configured for Autopilot
   - Scopes: `openid`, `email`, `profile`
   - Add `access_type=offline` and `prompt=consent` to the authorization URI parameters so Google can issue the refresh token Alexa needs to renew account links.
   - Add the Alexa Developer Console's redirect URL to the Google OAuth client's authorized redirect URIs.
5. Set `ALEXA_SKILL_ID` to the Skill ID shown in the Alexa Developer Console, then restart the backend.
6. Link the same Google account that is connected to the Autopilot account in the Alexa app. The backend verifies the signed Alexa request and validates the linked Google access token before accessing user data.

Until `ALEXA_SKILL_ID` and Google Sign-In are configured, the public Skill endpoint returns an explicit setup error. Never put Google client secrets in frontend code or chat.

The Alexa logo asset has not been supplied yet; the in-app button currently uses a separate generic voice icon and ALEXA label.
