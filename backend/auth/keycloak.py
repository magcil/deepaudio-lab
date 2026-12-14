from jwt import PyJWKClient
from pydantic_settings import BaseSettings, SettingsConfigDict


class KeycloakSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # Where the backend reaches Keycloak to fetch the signing keys.
    keycloak_server_url: str
    keycloak_realm: str
    # The SPA's public client. Only tokens issued to it are accepted, and its
    # client roles decide who is an admin.
    keycloak_client_id: str = "deepaudiolab"
    # Expected `iss` claim, i.e. the realm URL as the *browser* sees it. Only
    # needed when that differs from keycloak_server_url (e.g. docker compose,
    # where the backend uses http://keycloak:8080 and the browser localhost).
    keycloak_issuer: str | None = None

    @property
    def realm_url(self) -> str:
        return f"{self.keycloak_server_url.rstrip('/')}/realms/{self.keycloak_realm}"

    @property
    def issuer(self) -> str:
        return self.keycloak_issuer or self.realm_url


settings = KeycloakSettings()  # type: ignore[call-arg]

# The backend is a pure token *verifier*. It reads the realm's public signing keys
# from the JWKS (JSON Web Key Set) endpoint and validates JWT signatures locally —
# no client, secret, or service account is involved (JWKS is a realm-level,
# unauthenticated endpoint). PyJWKClient caches the key set (5 min by default) and
# selects the right key by the token's `kid` header, so verification keeps working
# across Keycloak signing-key rotation.
_JWKS_URL = f"{settings.realm_url}/protocol/openid-connect/certs"

jwks_client = PyJWKClient(_JWKS_URL)
