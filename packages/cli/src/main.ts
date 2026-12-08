import { parseArgs } from "node:util";
import { COMMANDS, UsageError, VERSION, runCommand, type Io, type Options } from "./commands.ts";

export const HELP = `eis-voxel ${VERSION} — EIS Voxel Network projects from the command line

Usage: eis-voxel <command> <project.json | -> [options]

Commands
  inspect      Processes, tabs, structures, parameters and data (JSON)
  simulate     Whole-cell and sample spectrum of a tab (CSV; --format json adds metrics)
  drt          Distribution of relaxation times (CSV)
  fit          Fit a tab to its measured spectrum (JSON; --write saves the fitted project)
  fit-global   Fit several tabs with shared parameters (JSON; --write applies the values)
  rve          Representative-volume check: whole grid vs its four quadrants (JSON)
  sweep        Sweep one parameter: macroscopic values, or spectra with --spectra (CSV)
  counterfactual
               DC resistance without each degradation mechanism (grain boundaries,
               cracks, contact loss, interphase, charge transfer) and its shares (JSON)
  scenarios    Contact loss, crack, interphase and their combinations, each raising
               the DC resistance by the same amount; --spectra adds sample spectra (JSON)

Input
  A project saved by the web app (v2 or v1 JSON); "-" reads it from stdin.
  The input file is never modified (--write / --output to it need --force).

Options
  -t, --tab <id|n|P>     Tab: id, 1-based position, or pressure in MPa if unique
                         (default: the active tab)
  -o, --output <file>    Write the result to a file instead of stdout
  -f, --format json|csv  Output format (simulate/drt/sweep/counterfactual/scenarios:
                         JSON or CSV; others: JSON)
      --plain            CSV without the leading "# key: value" metadata lines
      --progress         Report fit iterations on stderr
      --fmin, --fmax, --per-decade <n>
                         Frequency sweep for simulate / drt (model) / sweep --spectra /
                         scenarios --spectra
                         (default: the tab's measured frequencies, else 0.1 Hz–10 MHz, 8/decade)
      --source data|model  drt input (default: data if the tab has any)
      --mode cell|sample   drt of the whole cell, or of the sample without Rs + CPE
      --lambda <λ>       drt regularisation (default: the tab's)
      --max-iter <n>     Iteration limit for fit / fit-global
      --write <file>     fit / fit-global: save the project with the fitted values
      --force            Allow --output / --write to overwrite the input project
      --tabs <a,b,...>   fit-global: tabs (default: all tabs with data)
      --shared <k,...>   fit-global: shared parameters      (default: sigmaBulk,epsBulk,
      --individual <k,..>  fit-global: per-tab parameters      sigmaGb,epsGb shared; rs,cpeQ,cpeN per tab)
      --param <key> --min <v> --max <v> [--steps <n>] [--scale log|linear] [--spectra]
                         sweep (keys: sigmaBulk epsBulk sigmaGb epsGb delta epsVoid area
                         thickness particleSize rs cpeQ cpeN)
      --increase <%>     scenarios: DC resistance increase over the reference (default 30)
      --seed <n>         scenarios: seed of the lost columns and crack faces (default 1)
      --clusters <n>     scenarios: clusters the lost columns grow from (default 3)
      --depth <%>        scenarios: crack row depth below the top electrode (default 50)
  -h, --help             This help
  -v, --version          Version

Output
  stdout carries only the result (JSON or CSV); messages and progress go to stderr.
  Values are in SI units (Hz, Ohm, F, S/m, m); non-finite numbers are null in JSON
  and empty in CSV. Exit codes: 0 ok, 1 computation or input error, 2 usage error.
`;

export async function main(argv: string[], io: Io): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        tab: { type: "string", short: "t" },
        tabs: { type: "string" },
        output: { type: "string", short: "o" },
        format: { type: "string", short: "f" },
        plain: { type: "boolean" },
        progress: { type: "boolean" },
        fmin: { type: "string" },
        fmax: { type: "string" },
        "per-decade": { type: "string" },
        source: { type: "string" },
        mode: { type: "string" },
        lambda: { type: "string" },
        "max-iter": { type: "string" },
        write: { type: "string" },
        force: { type: "boolean" },
        shared: { type: "string" },
        individual: { type: "string" },
        param: { type: "string" },
        min: { type: "string" },
        max: { type: "string" },
        steps: { type: "string" },
        scale: { type: "string" },
        spectra: { type: "boolean" },
        increase: { type: "string" },
        seed: { type: "string" },
        clusters: { type: "string" },
        depth: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (err) {
    io.stderr(`eis-voxel: ${(err as Error).message}\nRun "eis-voxel --help" for usage.\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    io.stdout(`${VERSION}\n`);
    return 0;
  }
  if (values.help || positionals.length === 0) {
    if (values.help) io.stdout(HELP);
    else io.stderr(HELP);
    return values.help ? 0 : 2;
  }
  const [command, input, ...rest] = positionals;
  try {
    if (!Object.hasOwn(COMMANDS, command)) throw new UsageError(`Unknown command "${command}"`);
    if (!input) throw new UsageError(`${command}: missing project file (or "-" for stdin)`);
    if (rest.length) throw new UsageError(`Unexpected arguments: ${rest.join(" ")}`);
    await runCommand(io, command, input, values as Options);
    return 0;
  } catch (err) {
    const usage = err instanceof UsageError;
    io.stderr(`eis-voxel ${command}: ${(err as Error).message}\n`);
    if (usage) io.stderr(`Run "eis-voxel --help" for usage.\n`);
    return usage ? 2 : 1;
  }
}
