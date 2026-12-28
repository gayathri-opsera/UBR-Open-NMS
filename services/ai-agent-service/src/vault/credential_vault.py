"""Encrypted API key storage via credential vault — WO-042.

Security: plaintext keys are NEVER logged. Only vault refs are logged.
"""
import os
from typing import Optional

from cryptography.fernet import Fernet
import structlog

logger = structlog.get_logger()


class CredentialVault:
    """Encrypts and stores API keys in memory/env — NEVER log plaintext keys."""

    def __init__(self):
        key = os.getenv("VAULT_ENCRYPTION_KEY", "")
        if not key:
            # Generate ephemeral key for development
            key = Fernet.generate_key().decode()
        self._fernet = Fernet(key.encode() if isinstance(key, str) else key)
        self._store: dict[str, bytes] = {}

    def store(self, ref: str, plaintext_key: str) -> None:
        """Encrypt and store API key by vault reference. NEVER logs the key."""
        encrypted = self._fernet.encrypt(plaintext_key.encode())
        self._store[ref] = encrypted
        logger.info("vault.key_stored", ref=ref)  # ref only, not the key

    def retrieve(self, ref: str) -> Optional[str]:
        """Decrypt and return API key. Returns None if ref not found."""
        encrypted = self._store.get(ref)
        if not encrypted:
            return None
        return self._fernet.decrypt(encrypted).decode()

    def delete(self, ref: str) -> None:
        self._store.pop(ref, None)


# Singleton
_vault = CredentialVault()


def get_vault() -> CredentialVault:
    return _vault
