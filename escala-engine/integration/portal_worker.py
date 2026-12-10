from __future__ import annotations

import json
import sys

from integration.adapter import IntegrationError, run_portal_simulation


def main() -> int:
    try:
        raw = sys.stdin.buffer.read(1_000_001)
        if len(raw) > 1_000_000:
            raise IntegrationError("A solicitação da simulação excedeu o limite.")
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise IntegrationError("A solicitação da simulação deve ser um objeto.")
        result = run_portal_simulation(payload)
    except (UnicodeDecodeError, json.JSONDecodeError, IntegrationError) as error:
        write_json({"error": str(error)})
        return 2

    write_json(result)
    return 0


def write_json(value: dict) -> None:
    payload = json.dumps(value, ensure_ascii=False, allow_nan=False) + "\n"
    sys.stdout.buffer.write(payload.encode("utf-8"))
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    raise SystemExit(main())
