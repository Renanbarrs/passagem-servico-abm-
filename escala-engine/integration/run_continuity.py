"""Reproduce the fictitious continuity experiment without the portal or database."""
import argparse
import json
from pathlib import Path

from fairness_poc.four_phase import run_four_phase_column_generation
from integration.adapter import run_integration
from integration.continuity import run_continuity_simulation


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start-date", required=True)
    parser.add_argument("--scenario", choices=("standard", "changes"), default="changes")
    parser.add_argument("--mode", choices=("certified", "operational_provisional"), default="operational_provisional")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--details-dir", type=Path)
    args = parser.parse_args()

    def save(path, value):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")

    def runner(scenario):
        def poc_runner(*positional, **keywords):
            result = run_four_phase_column_generation(*positional, **keywords)
            if args.details_dir:
                save(args.details_dir / f"{scenario.id}-poc.json", result)
            return result
        report = run_integration(scenario, poc_runner=poc_runner)
        if args.details_dir:
            save(args.details_dir / f"{scenario.id}-integration.json", report)
        print(f"{scenario.start_date}: {report['status']}", flush=True)
        return report

    result = run_continuity_simulation(
        {"start_date": args.start_date, "scenario": args.scenario, "mode": args.mode}, runner=runner,
    )
    save(args.output, result)
    print(f"{result['status']}: {result['closedPeriods']}/3; {result['elapsedSeconds']:.1f}s")


if __name__ == "__main__":
    main()
