export interface KnowledgeEntry {
  pattern: RegExp;
  cause: string;
  fix: string;
  docs?: string;
}

const DOCS_BASE =
  'https://github.com/SanjayBabuSP/btp-health-check/blob/main/docs/05-reference/CF_ASSESSMENT.md';
const AUTH_DOCS = `${DOCS_BASE}#destination-auth`;
const CONNECTIVITY_DOCS = `${DOCS_BASE}#destination-connectivity`;
const MAPPING_DOCS = `${DOCS_BASE}#destination-mapping`;

/**
 * Maps frequent Destination, XSUAA, Cloud Connector and backend errors to a
 * likely cause and a fix. Community additions are the intended contribution
 * surface.
 */
export const KNOWLEDGE_BASE: readonly KnowledgeEntry[] = Object.freeze([
  {
    pattern: /unable to fetch saml assertion/i,
    cause:
      'The SAML bearer token exchange could not map the logged-in user to an assertion, usually because of name ID format or IdP user mapping.',
    fix: 'Set the destination NameIdFormat to the value expected by the backend, or map the user in the IdP and backend (for example SU01 / SAML2).',
    docs: AUTH_DOCS,
  },
  {
    pattern: /invalid_client/i,
    cause:
      'The OAuth client ID or secret is wrong, or the client is not registered for this token service.',
    fix: 'Compare clientId/clientSecret with the service key of the XSUAA or destination instance; re-create the service key if it was rotated.',
    docs: AUTH_DOCS,
  },
  {
    pattern: /invalid_grant/i,
    cause: 'The authorization grant is expired, revoked or not allowed for this client.',
    fix: 'Request a new user token and verify the grant type configured on the destination.',
    docs: AUTH_DOCS,
  },
  {
    pattern: /unsupported grant type/i,
    cause:
      'The destination authentication type and the token endpoint do not agree on the grant type.',
    fix: 'Match Authentication to the token service: client credentials, JWT bearer, user token exchange or SAML bearer.',
    docs: AUTH_DOCS,
  },
  {
    pattern: /invalid audience|audience.*not.*match/i,
    cause:
      'The user or client token was issued for a different audience than the destination expects.',
    fix: 'Request a token for the destination client ID or add the audience to the token configuration.',
    docs: AUTH_DOCS,
  },
  {
    pattern: /required scope|scope.*missing|insufficient_scope/i,
    cause: 'The user token lacks a scope required by the destination or backend.',
    fix: 'Add the scope to the role collection and obtain a new token; role changes do not affect existing tokens.',
    docs: AUTH_DOCS,
  },
  {
    pattern: /cloud connector.*location|location id|locationid/i,
    cause: 'The destination and the Cloud Connector binding disagree about the location ID.',
    fix: 'Set CloudConnectorLocationId on the destination to the location ID configured in the Cloud Connector, or clear it to use the default location.',
    docs: CONNECTIVITY_DOCS,
  },
  {
    pattern: /cloud connector.*not connected|tunnel.*not available|proxy.*unavailable/i,
    cause: 'The Cloud Connector tunnel is down or the subaccount connection is not available.',
    fix: 'Check the Cloud Connector cockpit connection, the subaccount assignment and the virtual host mapping.',
    docs: CONNECTIVITY_DOCS,
  },
  {
    pattern: /502 bad gateway|connectivity proxy/i,
    cause:
      'The connectivity proxy could not reach the on-premise system, usually because of a virtual host/port mapping or a down backend.',
    fix: 'Verify the Cloud Connector access control mapping and that the backend host and port are reachable.',
    docs: CONNECTIVITY_DOCS,
  },
  {
    pattern: /503 service unavailable|backend.*unavailable/i,
    cause: 'The backend or connectivity proxy is unavailable or overloaded.',
    fix: 'Check the backend health, Cloud Connector mapping and the connectivity service binding.',
    docs: CONNECTIVITY_DOCS,
  },
  {
    pattern: /401 unauthorized|unauthorized/i,
    cause:
      'The request reached the backend without valid credentials or with a user mapping the backend rejects.',
    fix: 'Check the destination authentication type, the user token, and the backend user/role mapping.',
    docs: AUTH_DOCS,
  },
  {
    pattern: /403 forbidden|forbidden/i,
    cause: 'The identity is valid but the backend or service denies the requested operation.',
    fix: 'Check backend authorizations and the scopes or roles carried by the user token.',
    docs: AUTH_DOCS,
  },
  {
    pattern: /404 not found|no destination/i,
    cause:
      'The destination name is wrong, the destination is in another subaccount/instance, or the backend path is wrong.',
    fix: 'List destinations with the Find Destination API, check the instance/subaccount level, and verify the destination URL and sap-client.',
    docs: MAPPING_DOCS,
  },
  {
    pattern: /principal propagation|user propagation/i,
    cause:
      'Principal propagation is configured but the user token or trust setup cannot produce a backend user.',
    fix: 'Check the trust between the subaccount and the backend, the destination authentication type and the user token.',
    docs: CONNECTIVITY_DOCS,
  },
  {
    pattern: /certificate.*expired|expired certificate/i,
    cause: 'A client certificate used by the destination or connectivity proxy has expired.',
    fix: 'Rotate the certificate and update the destination or keystore binding.',
    docs: AUTH_DOCS,
  },
  {
    pattern: /econnrefused|connection refused/i,
    cause:
      'Nothing is listening on the destination host and port from the network path used by the runtime.',
    fix: 'Check the URL, the Cloud Connector mapping and whether the backend is reachable from the BTP runtime.',
    docs: CONNECTIVITY_DOCS,
  },
  {
    pattern: /enotfound|getaddrinfo/i,
    cause: 'The destination host name cannot be resolved from the runtime.',
    fix: 'Check the URL and DNS resolution; for on-premise systems verify the Cloud Connector virtual host.',
    docs: CONNECTIVITY_DOCS,
  },
  {
    pattern: /timeout|etimedout/i,
    cause: 'The destination call did not complete within the configured timeout.',
    fix: 'Check backend latency and the destination or HTTP timeout settings.',
    docs: CONNECTIVITY_DOCS,
  },
  {
    pattern: /csrf/i,
    cause: 'The backend requires a CSRF token for the write request.',
    fix: 'Fetch a CSRF token and send it with the request, or use a read-only probe.',
    docs: MAPPING_DOCS,
  },
  {
    pattern: /sap-client|client.*not.*valid/i,
    cause: 'The sap-client parameter is missing or does not exist in the backend.',
    fix: 'Set the sap-client property on the destination and verify the client exists in the backend.',
    docs: MAPPING_DOCS,
  },
]);

/** Finds the first knowledge entry matching an error message. */
export function explainError(message: string): KnowledgeEntry | undefined {
  return KNOWLEDGE_BASE.find((entry) => entry.pattern.test(message));
}
