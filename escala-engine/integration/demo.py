from __future__ import annotations

import argparse
from dataclasses import replace
import json
from pathlib import Path

from .adapter import build_demo_scenario, run_integration


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Executa a integração experimental PoC L2 → motor L1."
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).parent / "reports" / "integration-demo.json",
        help="Caminho do relatório JSON consolidado.",
    )
    parser.add_argument(
        "--motor-time-limit",
        type=float,
        default=60.0,
        help="Orçamento global CP-SAT em segundos; não altera tolerâncias.",
    )
    parser.add_argument(
        "--vacation",
        action="store_true",
        help="Inclui férias fictícias com retorno durante o período.",
    )
    parser.add_argument(
        "--mid-period-entrant",
        action="store_true",
        help="Inclui um militar fictício que ingressa no sexto dia.",
    )
    args = parser.parse_args()

    scenario = build_demo_scenario(
        vacation=args.vacation,
        mid_period_entrant=args.mid_period_entrant,
    )
    scenario = replace(
        scenario,
        motor_time_limit_seconds=args.motor_time_limit,
    )
    report = run_integration(scenario)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    print(f"Estado: {report['status']}")
    print(f"Relatório: {args.output}")
    print(
        "PoC: "
        + str(report["poc"]["status"])
        + "; motor: "
        + str(report["motor"]["status"])
    )
    print(
        "Tempos (s): "
        + json.dumps(report["timings_seconds"], ensure_ascii=False, sort_keys=True)
    )
    if report["diagnostics"]:
        print("Diagnósticos:")
        for item in report["diagnostics"]:
            print(f"- {item}")
    return 0 if report["status"] in {
        "FULLY_CERTIFIED_NUMERICALLY",
        "PROVISIONAL_VALID_SCALE",
    } else 2


if __name__ == "__main__":
    raise SystemExit(main())
