"""Single source of truth for where the engine keeps its files.

The root is the folder that holds this package (``~/rotation-engine`` on a
phone or PC). ``ROTATION_ENGINE_HOME`` overrides it, which the tests use to
work in a throwaway folder.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Paths:
    root: Path

    @property
    def config(self) -> Path:
        return self.root / "config"

    @property
    def data(self) -> Path:
        return self.root / "data"

    @property
    def db(self) -> Path:
        return self.data / "rotation_engine.db"

    @property
    def backups(self) -> Path:
        return self.data / "backups"

    @property
    def vault(self) -> Path:
        return self.data / "vault.enc"

    @property
    def logs(self) -> Path:
        return self.root / "logs"

    @property
    def log_file(self) -> Path:
        return self.logs / "engine.jsonl"

    @property
    def inbox(self) -> Path:
        """Copies of documents the user picked to fill (originals untouched)."""
        return self.root / "inbox"

    @property
    def outbox(self) -> Path:
        """Filled copies, written only after the user confirms the preview."""
        return self.root / "outbox"

    @property
    def maps(self) -> Path:
        """Saved field maps for forms the user has filled before."""
        return self.config / "form_maps"

    def ensure(self) -> Paths:
        for d in (self.config, self.data, self.backups, self.logs,
                  self.inbox, self.outbox, self.maps):
            d.mkdir(parents=True, exist_ok=True)
        for private in (self.data, self.inbox, self.outbox, self.maps):
            _chmod(private, 0o700)
        return self


def _chmod(path: Path, mode: int) -> None:
    # Windows ignores most POSIX bits; that is expected, not an error.
    try:
        os.chmod(path, mode)
    except OSError:
        pass


def get_paths(root: str | os.PathLike[str] | None = None) -> Paths:
    if root is None:
        root = os.environ.get("ROTATION_ENGINE_HOME") or DEFAULT_ROOT
    return Paths(Path(root).expanduser().resolve())
