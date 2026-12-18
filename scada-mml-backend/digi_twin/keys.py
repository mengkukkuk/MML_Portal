"""Device API keys. Only the sha256 is stored; the plaintext is shown once."""
import hashlib
import hmac
import secrets

_PREFIX = "dtk_"


def new_key() -> str:
    """A fresh 256-bit key. High entropy is why an unsalted fast hash is enough."""
    return _PREFIX + secrets.token_urlsafe(32)


def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def matches(key: str, stored_hash: str | None) -> bool:
    """Constant-time comparison of a presented key against a stored hash."""
    if not key or not stored_hash:
        return False
    return hmac.compare_digest(hash_key(key), stored_hash)
