"""Token verification and the local user mirror."""

from conftest import OTHER_SIGNING_KEY, auth_header, make_token

from models.user import User


def test_valid_token_is_accepted_and_user_is_mirrored(client, db):
    response = client.get("/runs/", headers=auth_header("alice"))

    assert response.status_code == 200
    user = db.get(User, "alice")
    assert user is not None
    assert user.email == "alice@example.com"


def test_missing_token_is_rejected(client):
    assert client.get("/runs/").status_code == 401


def test_expired_token_is_rejected(client):
    response = client.get("/runs/", headers=auth_header("alice", expires_in=-60))

    assert response.status_code == 401
    assert response.json()["detail"] == "Token has expired"


def test_token_signed_with_another_key_is_rejected(client):
    token = make_token("alice", key=OTHER_SIGNING_KEY)

    response = client.get("/runs/", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401


def test_tampered_token_is_rejected(client):
    header, payload, signature = make_token("alice").split(".")
    forged = make_token("mallory", roles=("admin",)).split(".")[1]

    response = client.get("/runs/", headers={"Authorization": f"Bearer {header}.{forged}.{signature}"})

    assert response.status_code == 401


def test_garbage_token_is_rejected(client):
    assert client.get("/runs/", headers={"Authorization": "Bearer not-a-jwt"}).status_code == 401


def test_training_requires_regular_role(client):
    response = client.post("/train/", json={}, headers=auth_header("admin-only", roles=("admin",)))

    assert response.status_code == 403
