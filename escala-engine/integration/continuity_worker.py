from __future__ import annotations

import json
import sys

from integration.adapter import IntegrationError
from integration.continuity import run_continuity_simulation
from integration.portal_worker import write_json


def main() -> int:
    try:
        raw = sys.stdin.buffer.read(4097)
        if len(raw) > 4096:
            raise IntegrationError("Solicitação de continuidade excedeu o limite.")
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise IntegrationError("A solicitação deve ser um objeto.")
        report = run_continuity_simulation(payload)
    except (UnicodeDecodeError, json.JSONDecodeError, IntegrationError) as error:
        write_json({"error": str(error)})
        return 2
    write_json(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
