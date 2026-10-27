import type { AnalysisMethodWelch, AnalysisRow, AnalysisStatistics, AnalysisWelchStatistics } from "./analysis-workflow.js";
import { AnalysisWorkflowError } from "./analysis-workflow.js";

/*
 * Incomplete beta continued fraction adapted from jStat 1.9.6,
 * https://github.com/jstat/jstat/blob/1.9.6/src/special.js (MIT).
 * Copyright (c) 2013 jStat
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 * Adaptations: explicit convergence failure, tighter precision and bounded
 * bisection for the 95% critical value. Python uses libm lgamma; the independent
 * JS verification uses the published jStat gammaln approximation.
 */
function logGamma(x: number): number {
  const coefficients = [76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953]; // jStat binary64 values retained
  let y = x, temp = x + 5.5, series = 1.000000000190015;
  temp -= (x + 0.5) * Math.log(temp);
  for (const coefficient of coefficients) series += coefficient / ++y;
  return Math.log(2.5066282746310007 * series / x) - temp;
}
function betaFraction(x: number, a: number, b: number): number {
  const min = 1e-300, qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < min) d = min;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 10000; m++) {
    const twice = 2 * m;
    let aa = m * (b - m) * x / ((qam + twice) * (a + twice));
    d = 1 + aa * d; if (Math.abs(d) < min) d = min;
    c = 1 + aa / c; if (Math.abs(c) < min) c = min;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + twice) * (qap + twice));
    d = 1 + aa * d; if (Math.abs(d) < min) d = min;
    c = 1 + aa / c; if (Math.abs(c) < min) c = min;
    d = 1 / d;
    const delta = d * c; h *= delta;
    if (Math.abs(delta - 1) < 3e-15) return h;
  }
  throw new Error("beta_not_converged");
}
function betaI(x: number, a: number, b: number): number {
  if (x === 0) return 0;
  if (x === 1) return 1;
  if (!(x > 0 && x < 1)) throw new Error("beta_domain");
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x));
  return x < (a + 1) / (a + b + 2) ? bt * betaFraction(x,a,b) / a : 1 - bt * betaFraction(1-x,b,a) / b;
}
function twoSidedP(t: number, df: number): number {
  if (Math.abs(t) < 1) {
    const square = t * t;
    return 1 - betaI(square / (df + square), 0.5, df / 2);
  }
  return betaI(df / (df + t * t), df / 2, 0.5);
}
function critical95(df: number): number {
  let lo = 0, hi = 1;
  while (twoSidedP(hi, df) > 0.05) { hi *= 2; if (!Number.isFinite(hi)) throw new Error("critical_out_of_range"); }
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (twoSidedP(mid, df) > 0.05) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
function groupSummary(group: string, rows: readonly AnalysisRow[]) {
  const values = rows.flatMap(row => row.value === null ? [] : [row.value]);
  const n = values.length, sum = values.reduce((total, value) => total + value, 0), mean = n ? sum / n : null;
  let sampleStandardDeviation: number | null = null;
  const undefinedMetrics: Record<string, string> = {};
  if (n === 0) undefinedMetrics.sampleStandardDeviation = "no_valid_values";
  else if (n === 1) undefinedMetrics.sampleStandardDeviation = "requires_at_least_two_values";
  else {
    const anchor = values[0] ?? 0, scale = Math.max(...values.map(value => Math.abs(value - anchor)));
    if (scale === 0) sampleStandardDeviation = 0;
    else {
      const offsets = values.map(value => (value - anchor) / scale);
      const offsetMean = offsets.reduce((total, value) => total + value / n, 0);
      let square = 0, compensation = 0;
      for (const value of offsets) {
        const term = (value - offsetMean) ** 2 - compensation, next = square + term;
        compensation = (next - square) - term; square = next;
      }
      sampleStandardDeviation = scale * Math.sqrt(Math.max(0, square / (n - 1)));
    }
  }
  return {group, uniqueRows: rows.length, nonmissingRows:n, missingValueRows:rows.length-n, sum, mean, sampleStandardDeviation, undefinedMetrics};
}
/** Check only selected, nonmissing observations; never synthesize identifiers. */
export function checkWelchUnits(rows: readonly AnalysisRow[], method: AnalysisMethodWelch): void {
  if (method.variables.subject === null) return;
  const seen = new Map<string, string>();
  for (const row of rows) {
    if (row.value === null || (row.group !== method.comparison.referenceGroup && row.group !== method.comparison.comparisonGroup)) continue;
    if (row.subject === null) throw new AnalysisWorkflowError("unit_missing", undefined, {record: row.sourceRecord ?? 1,field:method.variables.subject});
    const existing = seen.get(row.subject);
    if (existing !== undefined) throw new AnalysisWorkflowError(existing === row.group ? "unit_duplicate" : "unit_cross_group", undefined, {record: row.sourceRecord ?? 1,field:method.variables.subject});
    seen.set(row.subject, row.group);
  }
}
export function computeWelchStatistics(rows: readonly AnalysisRow[], method: AnalysisMethodWelch): AnalysisStatistics {
  checkWelchUnits(rows, method);
  const refRows = rows.filter(row => row.group === method.comparison.referenceGroup);
  const cmpRows = rows.filter(row => row.group === method.comparison.comparisonGroup);
  const ref = groupSummary(method.comparison.referenceGroup, refRows), cmp = groupSummary(method.comparison.comparisonGroup, cmpRows);
  const valid = ref.nonmissingRows + cmp.nonmissingRows, selected = refRows.length + cmpRows.length;
  const sum = ref.sum + cmp.sum;
  const result: AnalysisWelchStatistics = {
    schemaVersion:"1.0.0",algorithm:"sestina-welch/1.0.0",referenceGroup:ref.group,comparisonGroup:cmp.group,
    status:"not_estimable",reason:"insufficient_sample",estimate:null,standardError:null,degreesOfFreedom:null,t:null,pTwoSided:null,ci95:{lower:null,upper:null},
    sampleFlow:{inputRows:rows.length,selectedRows:selected,unselectedRows:rows.length-selected,missingValueRows:selected-valid,referenceValidRows:ref.nonmissingRows,comparisonValidRows:cmp.nonmissingRows,unitCheck:method.variables.subject === null ? "not_provided" : "checked"},
  };
  if (ref.nonmissingRows >= 2 && cmp.nonmissingRows >= 2) {
    if (ref.sampleStandardDeviation === 0 && cmp.sampleStandardDeviation === 0) result.reason = "both_zero_variance";
    else try {
      const a = (ref.sampleStandardDeviation ?? 0) / Math.sqrt(ref.nonmissingRows), b = (cmp.sampleStandardDeviation ?? 0) / Math.sqrt(cmp.nonmissingRows);
      const se = Math.hypot(a,b), wa = a / se, wb = b / se;
      const df = 1 / (wa ** 4 / (ref.nonmissingRows - 1) + wb ** 4 / (cmp.nonmissingRows - 1));
      const estimate = (cmp.mean ?? 0) - (ref.mean ?? 0), t = estimate / se, p = twoSidedP(t,df), margin = critical95(df) * se;
      const lower = estimate - margin, upper = estimate + margin;
      if (![se,df,estimate,t,p,lower,upper].every(Number.isFinite) || se < 2.2250738585072014e-308 || p <= 0 || p > 1 || lower === upper) throw new Error("numerical_failure");
      Object.assign(result,{status:"estimable",reason:null,estimate,standardError:se,degreesOfFreedom:df,t,pTwoSided:p,ci95:{lower,upper}});
    } catch { result.reason = "numerical_failure"; }
  }
  return {schemaVersion:"1.0.0",methodVersion:"1.0.0",inputRows:rows.length,uniqueRows:selected,duplicateRows:0,missingValueRows:selected-valid,nonmissingRows:valid,sum,mean:valid ? sum / valid : null,groups:[ref,cmp],processedRows:rows.length,unprocessedRows:0,welch:result};
}

/** Preserve the fixed v2 parser implementation, then replace only its analysis body. */
export function createWelchPythonScript(method: AnalysisMethodWelch, parserScript: string): string {
  const first = parserScript.indexOf("def analyze(path):"), last = parserScript.indexOf('if __name__ == "__main__":', first);
  if (first < 0 || last < first) throw new Error("welch_parser_unavailable");
  const methodLine = `METHOD = json.loads(${JSON.stringify(JSON.stringify(method))})`;
  const prefix = parserScript.slice(0, first)
    .replace("# Sestina descriptive-statistics/2.0.0\n# Sample standard deviation uses n-1. Median averages the two middle values for even n.", "# Sestina welch-two-sample/1.0.0\n# Welch-Satterthwaite two-sided test; comparison minus reference; H0=0; 95% CI.\n# Source: https://www.itl.nist.gov/div898/handbook/eda/section3/eda353.htm\n# Numeric implementation: jStat incomplete beta/1.9.6, stdlib lgamma and bounded bisection.")
    .replace(/^METHOD = json\.loads\(.*\)$/m, methodLine);
  const body = String.raw`
# Student-t two-sided tail: regularized incomplete beta. The continued fraction
# adapts jStat 1.9.6 special.js, Copyright (c) 2013 jStat, MIT licensed.
# https://github.com/jstat/jstat/blob/1.9.6/LICENSE
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
# The above copyright notice and this permission notice shall be included in
# all copies or substantial portions of the Software.
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
# THE SOFTWARE.
def beta_fraction(x, a, b):
    minimum = 1e-300
    qab, qap, qam = a+b, a+1, a-1
    c, d = 1.0, 1-qab*x/qap
    if abs(d) < minimum: d = minimum
    d = 1/d
    h = d
    for m in range(1, 10001):
        m2 = 2*m
        aa = m*(b-m)*x/((qam+m2)*(a+m2))
        d = 1+aa*d
        if abs(d) < minimum: d = minimum
        c = 1+aa/c
        if abs(c) < minimum: c = minimum
        d = 1/d
        h *= d*c
        aa = -(a+m)*(qab+m)*x/((a+m2)*(qap+m2))
        d = 1+aa*d
        if abs(d) < minimum: d = minimum
        c = 1+aa/c
        if abs(c) < minimum: c = minimum
        d = 1/d
        delta = d*c
        h *= delta
        if abs(delta-1) < 3e-15: return h
    raise ArithmeticError("beta_not_converged")
def beta_i(x, a, b):
    if x == 0: return 0.0
    if x == 1: return 1.0
    if not 0 < x < 1: raise ArithmeticError("beta_domain")
    bt = math.exp(math.lgamma(a+b)-math.lgamma(a)-math.lgamma(b)+a*math.log(x)+b*math.log1p(-x))
    return bt*beta_fraction(x,a,b)/a if x < (a+1)/(a+b+2) else 1-bt*beta_fraction(1-x,b,a)/b
def two_sided(t, df):
    if abs(t) < 1:
        square = t*t
        return 1-beta_i(square/(df+square), 0.5, df/2)
    return beta_i(df/(df+t*t), df/2, 0.5)
def critical_95(df):
    lo, hi = 0.0, 1.0
    while two_sided(hi,df) > 0.05:
        hi *= 2
        if not math.isfinite(hi): raise ArithmeticError("critical_out_of_range")
    for _ in range(100):
        mid = (lo+hi)/2
        if two_sided(mid,df) > 0.05: lo = mid
        else: hi = mid
    return (lo+hi)/2
def analyze(path):
    records, columns = read_data(path)
    mapped = [field for field in VARIABLES.values() if field is not None]
    if len(mapped) != len(set(mapped)) or any(field not in columns for field in mapped): raise ValueError("invalid_dataset")
    reference, comparison = METHOD["comparison"]["referenceGroup"], METHOD["comparison"]["comparisonGroup"]
    groups = {reference: {"count":0,"missing":0,"values":[]}, comparison: {"count":0,"missing":0,"values":[]}}
    seen = {}
    for index, row in enumerate(records,1):
        subject = parse_label(VARIABLES["subject"], row.get(VARIABLES["subject"]) if VARIABLES["subject"] else None, index)
        group = parse_label(VARIABLES["group"], row.get(VARIABLES["group"]), index)
        value = parse_numeric(VARIABLES["value"], row.get(VARIABLES["value"]), index)
        if group not in groups: continue
        current = groups[group]
        current["count"] += 1
        if value is None: current["missing"] += 1
        else:
            if VARIABLES["subject"] is not None:
                if subject is None: raise ValueError("unit_missing")
                if subject in seen: raise ValueError("unit_duplicate" if seen[subject] == group else "unit_cross_group")
                seen[subject] = group
            current["values"].append(value)
    def group_result(group):
        value = groups[group]
        full = summary(value["values"],value["count"],value["missing"])
        full["undefinedMetrics"] = {key:reason for key,reason in full["undefinedMetrics"].items() if key == "sampleStandardDeviation"}
        return {"group":group, **{key:full[key] for key in ("uniqueRows","nonmissingRows","missingValueRows","sum","mean","sampleStandardDeviation","undefinedMetrics")}}
    ref, cmp = group_result(reference), group_result(comparison)
    selected = ref["uniqueRows"] + cmp["uniqueRows"]
    valid = ref["nonmissingRows"] + cmp["nonmissingRows"]
    total = ref["sum"] + cmp["sum"]
    result = dict(schemaVersion="1.0.0",algorithm="sestina-welch/1.0.0",referenceGroup=reference,comparisonGroup=comparison,status="not_estimable",reason="insufficient_sample",estimate=None,standardError=None,degreesOfFreedom=None,t=None,pTwoSided=None,ci95=dict(lower=None,upper=None),sampleFlow=dict(inputRows=len(records),selectedRows=selected,unselectedRows=len(records)-selected,missingValueRows=selected-valid,referenceValidRows=ref["nonmissingRows"],comparisonValidRows=cmp["nonmissingRows"],unitCheck="not_provided" if VARIABLES["subject"] is None else "checked"))
    if ref["nonmissingRows"] >= 2 and cmp["nonmissingRows"] >= 2:
        if ref["sampleStandardDeviation"] == 0 and cmp["sampleStandardDeviation"] == 0: result["reason"] = "both_zero_variance"
        else:
            try:
                a = ref["sampleStandardDeviation"] / math.sqrt(ref["nonmissingRows"])
                b = cmp["sampleStandardDeviation"] / math.sqrt(cmp["nonmissingRows"])
                se = math.hypot(a,b)
                wa, wb = a/se, b/se
                df = 1/(wa**4/(ref["nonmissingRows"]-1)+wb**4/(cmp["nonmissingRows"]-1))
                estimate = cmp["mean"]-ref["mean"]
                t = estimate/se
                p = two_sided(t,df)
                margin = critical_95(df)*se
                lower, upper = estimate-margin, estimate+margin
                if not all(math.isfinite(x) for x in (se,df,estimate,t,p,lower,upper)) or se < 2.2250738585072014e-308 or p <= 0 or p > 1 or lower == upper: raise ArithmeticError("numerical_failure")
                result.update(status="estimable",reason=None,estimate=estimate,standardError=se,degreesOfFreedom=df,t=t,pTwoSided=p,ci95=dict(lower=lower,upper=upper))
            except (ArithmeticError, ValueError, OverflowError): result["reason"] = "numerical_failure"
    return dict(schemaVersion="1.0.0",methodVersion="1.0.0",inputRows=len(records),uniqueRows=selected,duplicateRows=0,missingValueRows=selected-valid,nonmissingRows=valid,sum=total,mean=total/valid if valid else None,groups=[ref,cmp],processedRows=len(records),unprocessedRows=0,welch=result)
`;
  return `${prefix}${body}${parserScript.slice(last)}`;
}
