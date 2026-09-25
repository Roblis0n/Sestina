/** MiniMax-inspired signals; the service, not this detector or model, owns stopping. */
export class ProgressGuard {
  private actions: string[] = [];
  private results: string[] = [];
  private errors: string[] = [];
  private seen = new Set<string>();
  private repeats = 0;
  observe(
    action: string,
    result: string,
    error: string | null,
    progress: string | null,
  ) {
    const fresh = progress !== null && !this.seen.has(progress);
    if (progress) this.seen.add(progress);
    this.actions.push(action);
    this.results.push(result);
    this.errors.push(error ?? "");
    for (const list of [this.actions, this.results, this.errors])
      if (list.length > 6) list.shift();
    const same = (xs: string[]) =>
      xs.length >= 3 && new Set(xs.slice(-3)).size === 1;
    const a = this.actions,
      n = a.length,
      abab = n >= 4 && a[n - 1] === a[n - 3] && a[n - 2] === a[n - 4];
    const signal =
      error && same(this.errors)
        ? "same_error_family"
        : !fresh && same(a)
          ? "exact_action_repeat"
          : !fresh && same(this.results)
            ? "exact_result_repeat"
            : !fresh && abab
              ? "abab_action_cycle"
              : null;
    if (fresh && !error) this.repeats = 0;
    else this.repeats++;
    return {
      signal,
      action:
        signal && this.repeats >= 5
          ? ("pause" as const)
          : signal && this.repeats >= 3
            ? ("remind" as const)
            : ("continue" as const),
    };
  }
}
