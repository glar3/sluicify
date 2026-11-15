import * as oidc from "openid-client";

// Sign-in only: we ask for the least each provider allows, use the result to
// identify the person, and throw the provider's tokens away.
//
// Each provider: { start({ redirectUri, state, nonce, codeChallenge }) -> URL,
//                  finish({ callbackUrl, redirectUri, state, nonce, codeVerifier }) -> { id, label } }

// http:// is only accepted for a local test provider.
const localHttp = (url) => url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);

// Google: OpenID Connect, so the ID token proves who signed in.
function google({ clientId, clientSecret, issuer }) {
  const issuerUrl = new URL(issuer);
  let configP;
  const getConfig = () => {
    configP ??= oidc
      .discovery(issuerUrl, clientId, clientSecret, undefined, localHttp(issuerUrl) ? { execute: [oidc.allowInsecureRequests] } : undefined)
      .then((config) => {
        oidc.enableNonRepudiationChecks(config); // also verify the ID token's signature against Google's keys
        return config;
      })
      .catch((err) => {
        configP = undefined; // retry discovery next time
        throw err;
      });
    return configP;
  };

  return {
    async start({ redirectUri, state, nonce, codeChallenge }) {
      return oidc.buildAuthorizationUrl(await getConfig(), {
        redirect_uri: redirectUri,
        scope: "openid email",
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
    },
    async finish({ callbackUrl, redirectUri, state, nonce, codeVerifier }) {
      const tokens = await oidc.authorizationCodeGrant(
        await getConfig(),
        callbackUrl,
        { pkceCodeVerifier: codeVerifier, expectedState: state, expectedNonce: nonce, idTokenExpected: true },
        { redirect_uri: redirectUri },
      );
      const claims = tokens.claims(); // issuer, audience, expiry and nonce already checked
      if (!claims?.sub) throw new Error("No subject in ID token");
      return { id: String(claims.sub), label: typeof claims.email === "string" ? claims.email.slice(0, 200) : null };
    },
  };
}

// GitHub: OAuth (GitHub user sign-in isn't OpenID Connect). No scopes: the
// token can only read the public profile, which we read once for the id.
function github({ clientId, clientSecret, baseUrl, apiUrl }) {
  const base = new URL(baseUrl);
  const config = new oidc.Configuration(
    {
      issuer: base.href,
      authorization_endpoint: new URL("/login/oauth/authorize", base).href,
      token_endpoint: new URL("/login/oauth/access_token", base).href,
    },
    clientId,
    clientSecret,
  );
  if (localHttp(base)) oidc.allowInsecureRequests(config);

  return {
    async start({ redirectUri, state, codeChallenge }) {
      return oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
    },
    async finish({ callbackUrl, redirectUri, state, codeVerifier }) {
      const tokens = await oidc.authorizationCodeGrant(
        config,
        callbackUrl,
        { pkceCodeVerifier: codeVerifier, expectedState: state },
        { redirect_uri: redirectUri },
      );
      const res = await fetch(new URL("/user", apiUrl), {
        headers: {
          authorization: `Bearer ${tokens.access_token}`,
          accept: "application/vnd.github+json",
          "user-agent": "Sluicify",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`GitHub user lookup failed: ${res.status}`);
      const user = await res.json();
      if (!Number.isSafeInteger(user?.id)) throw new Error("No user id from GitHub");
      return { id: String(user.id), label: typeof user.login === "string" ? user.login.slice(0, 100) : null };
    },
  };
}

// Only providers with credentials configured are offered.
export function createProviders(cfg) {
  const providers = {};
  if (cfg.google.clientId && cfg.google.clientSecret) providers.google = google(cfg.google);
  if (cfg.github.clientId && cfg.github.clientSecret) providers.github = github(cfg.github);
  return providers;
}
