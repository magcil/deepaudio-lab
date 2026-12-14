from typing import NamedTuple

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClientError
from sqlalchemy.orm import Session

from auth.keycloak import jwks_client, settings
from db.session import get_db
from repositories import user_repository
from schemas.user_info import UserInfo

bearer_scheme = HTTPBearer()


def verify_token(token: str) -> UserInfo:
    """Verify a Keycloak JWT and extract the user's identity and roles.

    Resolves the realm's RS256 signing key from the JWKS endpoint (by the token's
    `kid`) and validates the signature locally. Extracts standard OIDC claims
    (`sub`, `preferred_username`, `email`, `given_name`, `family_name`) and this
    application's client roles from the `resource_access` claim.

    The realm may be shared with other applications, so the token must also have
    been issued by our realm (`iss`) to our client (`azp`), and realm roles are
    ignored: an `admin` of another application is not an admin here.

    Args:
        token (str): A raw JWT access token issued by Keycloak.

    Raises:
        HTTPException 401: If the token has expired.
        HTTPException 401: If the token is invalid, cannot be decoded, was issued
            by another realm or to another client, or its signing key cannot be
            resolved from the realm's JWKS.

    Returns:
        UserInfo: The authenticated user's identity and assigned client roles.
    """
    try:
        signing_key = jwks_client.get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=settings.issuer,
            # Keycloak doesn't put a public client in its own tokens' `aud`;
            # `azp` (authorized party) names the client instead.
            options={"verify_aud": False},
        )
        if claims.get("azp") != settings.keycloak_client_id:
            raise jwt.InvalidTokenError("Token was not issued to this application")
        roles = claims.get("resource_access", {}).get(settings.keycloak_client_id, {}).get("roles", [])
        return UserInfo(
            sub=claims["sub"],
            username=claims["preferred_username"],
            email=claims.get("email"),
            first_name=claims.get("given_name"),
            last_name=claims.get("family_name"),
            roles=roles,
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired",
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    except (jwt.InvalidTokenError, PyJWKClientError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        ) from None


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> UserInfo:
    """FastAPI dependency that resolves the authenticated user from a Bearer token.

    Verifies the JWT from the `Authorization` header, upserts the user's profile
    in the local database (so the local `user` table stays in sync with Keycloak),
    and returns the resolved identity.

    Args:
        credentials (HTTPAuthorizationCredentials): Bearer token extracted from
            the `Authorization` header by FastAPI's `HTTPBearer` scheme.
        db (Session): SQLAlchemy database session.

    Returns:
        UserInfo: The authenticated user's identity and client roles.
    """
    user = verify_token(credentials.credentials)
    user_repository.upsert(
        db,
        id=user.sub,
        username=user.username,
        email=user.email,
        first_name=user.first_name,
        last_name=user.last_name,
    )
    return user


class StreamAuth(NamedTuple):
    """Identity for a long-lived streaming connection."""

    user: UserInfo
    expires_at: float | None
    """Unix time the access token expires; the stream must end by then."""


def get_stream_user(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)) -> StreamAuth:
    """FastAPI dependency for long-lived streaming endpoints (Server-Sent Events).

    Unlike `get_current_user` it takes no database session, so a stream that
    stays open for minutes doesn't hold a pooled connection the whole time
    (the user row is already kept in sync by every regular request). It also
    returns the token's expiry so the stream can close when the token does;
    the client then reconnects with a refreshed token.

    Args:
        credentials (HTTPAuthorizationCredentials): Bearer token from the
            `Authorization` header.

    Raises:
        HTTPException 401: If the token is expired or invalid.

    Returns:
        StreamAuth: The authenticated user and the token's expiry time.
    """
    user = verify_token(credentials.credentials)
    # Signature and expiry were just verified by verify_token; this only reads `exp`.
    exp = jwt.decode(credentials.credentials, options={"verify_signature": False}).get("exp")
    return StreamAuth(user=user, expires_at=float(exp) if exp is not None else None)
