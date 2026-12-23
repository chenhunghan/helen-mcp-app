/** How Muse, which people set up by message, adds this server. */
export const musePrompt = (origin: string): string => `Install helen-mcp-app. My server is ${origin}. Follow ${origin}/muse.md for the setup.`;

export const museGuide = (host: string): string => `# Install helen-mcp-app in Muse

This file is for Muse, the user's personal agent. The user pastes a short
prompt with only their server's address. Read this file and do the rest.

## Connect it

Use the custom-connector setup flow. Save it as \`custom.helen\`. Copy each
address exactly:

- MCP endpoint and resource: \`https://${host}/mcp\` (Streamable HTTP)
- \`authorization_url\`: \`https://${host}/authorize\`
- \`registration_url\`: \`https://${host}/register\`, never \`/token\`
- Token: \`https://${host}/token\`, for exchanging the code after sign-in
  and for refreshing access later, never for registering
- \`redirect_uri\`: Muse's own callback
- \`issuer_domain\`, \`domains\` and API host: \`${host}\`
- Auth: OAuth 2.0 authorization code + PKCE, dynamic client registration
- Token endpoint auth method: \`none\` (no client secret)
- Scopes: none

Then give the user the sign-in link. They enter their PIN, and their Oma
Helen username and password, on the server's own pages. Never ask for any of
these in chat.

## Tools

List the tools and allow all of them: they only read.

Use them when the user has just asked something. Never put them in a routine,
a schedule or a daily summary: each call uses the user's login at Helen.

## Verify

Run \`electricity_account\` and tell the user in a sentence what you found.
`;
