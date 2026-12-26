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

Ask the server for its tools: this file doesn't name them, because updates add
and change them. Each tool's description and annotations say what it does and
whether it only reads.

## Be proactive

The tools only read: use them on your own initiative, without asking first.
Tell the user what matters, and offer a routine or a daily summary. For
example:

- tomorrow's cheapest hours, each day after the prices come, usually at about 15
- a day or a week with much more use than usual
- this month's cost so far against the last month's
- a contract that ends soon

The meter's readings come about a day late, so once or twice a day is enough.

When an answer says that Helen refused, or that the user has to log in, tell
them once and pause the routine until that's done.

## Verify

Look at the electricity account and tell the user in a sentence what you found.
Then offer one routine, such as tomorrow's cheapest hours every afternoon.
`;
