// A local stand-in for Google (OpenID Connect) and GitHub (OAuth) so sign-in
// can be tested without real accounts. It is NOT a test of the real
// providers: those need registered apps (docs/devel/accounts-setup.md).
import express from "express";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

export async function startFakeProvider({ clientId = "test-client", clientSecret = "test-secret" } = {}) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map(); // code -> { challenge, redirectUri, claims, githubUser }
  const tokens = new Map(); // access token -> github user
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
    s.unref();
  });
  const issuer = `http://127.0.0.1:${server.address().port}`;
  const overrides = {}; // per-test tampering: { iss, aud, nonce, signWith }

  app.get("/.well-known/openid-configuration", (_req, res) =>
    res.json({
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      jwks_uri: `${issuer}/jwks`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
    }),
  );
  app.get("/jwks", (_req, res) => res.json({ keys: [jwk] }));

  const s256 = (v) => createHash("sha256").update(v).digest("base64url");
  const checkClient = (req) => req.body.client_id === clientId && req.body.client_secret === clientSecret;

  // Google-style token endpoint: returns a signed ID token.
  app.post("/token", async (req, res) => {
    const grant = codes.get(req.body.code);
    codes.delete(req.body.code);
    if (!grant || !checkClient(req) || s256(req.body.code_verifier ?? "") !== grant.challenge || req.body.redirect_uri !== grant.redirectUri) {
      return res.status(400).json({ error: "invalid_grant" });
    }
    const idToken = await new SignJWT({ ...grant.claims, nonce: overrides.nonce ?? grant.claims.nonce })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(overrides.iss ?? issuer)
      .setAudience(overrides.aud ?? clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(overrides.signWith ?? privateKey);
    res.json({ access_token: randomBytes(8).toString("hex"), token_type: "Bearer", expires_in: 300, id_token: idToken });
  });

  // GitHub-style token endpoint and user API.
  app.post("/login/oauth/access_token", (req, res) => {
    const grant = codes.get(req.body.code);
    codes.delete(req.body.code);
    if (!grant || !checkClient(req) || s256(req.body.code_verifier ?? "") !== grant.challenge) {
      return res.status(400).json({ error: "bad_verification_code" });
    }
    const token = randomBytes(8).toString("hex");
    tokens.set(token, grant.githubUser);
    res.json({ access_token: token, token_type: "bearer", scope: "" });
  });
  app.get("/user", (req, res) => {
    const user = tokens.get((req.get("authorization") ?? "").replace(/^Bearer /, ""));
    if (!user) return res.status(401).json({ message: "Bad credentials" });
    res.json(user);
  });

  // For a real browser (e2e): the consent screen approves at once as `who`.
  const who = {};
  app.get(["/authorize", "/login/oauth/authorize"], (req, res) => {
    res.redirect(fake.approve(new URL(req.originalUrl, issuer).href, who).href);
  });

  const fake = {
    issuer,
    clientId,
    clientSecret,
    overrides,
    who,
    // What the real provider does after the person approves: remember a code
    // for this authorization request and send them back with it.
    approve(authorizeUrl, { sub = "google-sub-1", email = "a@example.com", githubUser = { id: 1001, login: "octo" } } = {}) {
      const url = new URL(authorizeUrl);
      const code = randomBytes(8).toString("hex");
      codes.set(code, {
        challenge: url.searchParams.get("code_challenge"),
        redirectUri: url.searchParams.get("redirect_uri"),
        claims: { sub, email, email_verified: true, nonce: url.searchParams.get("nonce") ?? undefined },
        githubUser,
      });
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state"));
      return back;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
  return fake;
}
