/**
 * OLS with HC3 inference. The implementation is versioned independently of
 * the older Welch implementation; generated scripts contain their own parser.
 *
 * Each column is centred and scaled by its largest absolute centred value.
 * Householder QR with column pivoting solves the scaled problem. Rank uses
 * 32*eps*max(n,k)*sqrt(n); an infinity-norm condition estimate of the
 * triangular R above 1e10 is rejected. Neither X'X nor its inverse is formed.
 * HC3 is unavailable if any diagonal leverage has 1-h <= 1e-10. These are
 * explicit numerical conventions, not conclusions about research validity.
 */
export type OlsEstimateReason = "insufficient_sample" | "constant_predictor" | "rank_deficient" | "ill_conditioned" | "non_finite_input" | "numerical_failure" | "representation_unavailable";
export type OlsInferenceReason = "insufficient_residual_degrees_of_freedom" | "perfect_fit" | "near_unit_leverage" | "zero_standard_error" | "numerical_failure" | "t_out_of_range" | "interval_unrepresentable" | "representation_unavailable";
export type OlsUnavailableField = "estimate" | "standardError" | "t" | "ci95.lower" | "ci95.upper";
export interface OlsCoefficient {
  termId: string;
  estimate: number | null;
  estimateReason: OlsEstimateReason | null;
  standardError: number | null;
  t: number | null;
  pTwoSided: number | null;
  log10PTwoSided: number | null;
  pValueStatus: "available" | "underflow" | "not_estimable";
  ci95: { lower: number | null; upper: number | null };
  inferenceReason: OlsInferenceReason | null;
  representationUnavailable?: OlsUnavailableField[];
}
export interface OlsStatistics {
  schemaVersion: "1.0.0";
  algorithm: "sestina-ols-hc3/1.0.0";
  status: "estimable" | "not_estimable";
  reason: OlsEstimateReason | null;
  n: number;
  k: number;
  degreesOfFreedom: number | null;
  rSquared: number | null;
  adjustedRSquared: number | null;
  fitUndefinedReason: "constant_outcome" | "insufficient_residual_degrees_of_freedom" | "not_estimable" | null;
  covariance: (number | null)[][] | null;
  covarianceUndefinedReason: "insufficient_residual_degrees_of_freedom" | "perfect_fit" | "near_unit_leverage" | "numerical_failure" | "unrepresentable" | "representation_unavailable" | "not_estimable" | null;
  coefficients: OlsCoefficient[];
}
export interface OlsRow { y: number; x: readonly number[] }
export interface OlsScriptMethod {
  variables: { subject: string | null; outcome: string; predictors: readonly string[] };
  preparation: { missingMarkers: Readonly<Record<string, readonly string[]>> };
}

/* Adapted from jStat 1.9.6 special.js, https://github.com/jstat/jstat/blob/1.9.6/src/special.js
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
 * THE SOFTWARE. */
function logGamma(x: number): number {
  const coefficients = [76.18009172947146,-86.50532032941678,24.01409824083091,-1.231739572450155,0.001208650973866179,-0.000005395239384953];
  let y=x, temp=x+5.5, series=1.000000000190015;
  temp -= (x+0.5)*Math.log(temp);
  for (const coefficient of coefficients) series += coefficient / ++y;
  return Math.log(2.5066282746310007*series/x)-temp;
}
function betaFraction(x: number, a: number, b: number): number {
  const min=1e-300, qab=a+b, qap=a+1, qam=a-1;
  let c=1, d=1-qab*x/qap;
  if (Math.abs(d)<min) d=min;
  d=1/d; let h=d;
  for (let m=1;m<=10000;m++) {
    const twice=2*m;
    let aa=m*(b-m)*x/((qam+twice)*(a+twice));
    d=1+aa*d; if (Math.abs(d)<min) d=min;
    c=1+aa/c; if (Math.abs(c)<min) c=min;
    d=1/d; h*=d*c;
    aa=-(a+m)*(qab+m)*x/((a+twice)*(qap+twice));
    d=1+aa*d; if (Math.abs(d)<min) d=min;
    c=1+aa/c; if (Math.abs(c)<min) c=min;
    d=1/d; const delta=d*c; h*=delta;
    if (Math.abs(delta-1)<3e-15) return h;
  }
  throw new Error("beta_not_converged");
}
function logBetaI(logX: number, a: number, b: number): number {
  if (logX === -Infinity) return -Infinity;
  const x=Math.exp(logX);
  if (x>=1) return 0;
  const common=logGamma(a+b)-logGamma(a)-logGamma(b)+a*logX+b*Math.log1p(-x);
  if (x<(a+1)/(a+b+2)) return common+Math.log(betaFraction(x,a,b))-Math.log(a);
  const complement=common+Math.log(betaFraction(1-x,b,a))-Math.log(b);
  return Math.log1p(-Math.exp(complement));
}
/** Natural-log probability; logAbsT avoids overflow in t*t and p. */
function logTwoSidedP(logAbsT: number, df: number): number {
  if (logAbsT === -Infinity) return 0;
  if (logAbsT<0) {
    const sq=Math.exp(2*logAbsT), x=sq/(df+sq);
    if (x===0) return 0;
    const logPart=logBetaI(Math.log(x),0.5,df/2);
    return Math.log1p(-Math.exp(logPart));
  }
  const logRatio=2*logAbsT-Math.log(df);
  const logX=logRatio>700 ? -logRatio : -Math.log1p(Math.exp(logRatio));
  return logBetaI(logX,df/2,0.5);
}
function critical95(df: number): number {
  let lo=0, hi=1;
  const target=Math.log(0.05);
  while (logTwoSidedP(Math.log(hi),df)>target) { hi*=2; if (!Number.isFinite(hi)) throw new Error("critical_out_of_range"); }
  for (let i=0;i<100;i++) { const mid=(lo+hi)/2; if (logTwoSidedP(Math.log(mid),df)>target) lo=mid; else hi=mid; }
  return (lo+hi)/2;
}
function blank(terms: readonly string[], n: number, reason: OlsEstimateReason): OlsStatistics {
  return {schemaVersion:"1.0.0",algorithm:"sestina-ols-hc3/1.0.0",status:"not_estimable",reason,n,k:terms.length,degreesOfFreedom:null,rSquared:null,adjustedRSquared:null,fitUndefinedReason:"not_estimable",covariance:null,covarianceUndefinedReason:"not_estimable",coefficients:terms.map(termId=>({termId,estimate:null,estimateReason:reason,standardError:null,t:null,pTwoSided:null,log10PTwoSided:null,pValueStatus:"not_estimable",ci95:{lower:null,upper:null},inferenceReason:null}))};
}
function mean(values: readonly number[]): number {
  const anchor=values[0] ?? 0;
  let sum=0, compensation=0;
  for (const value of values) { const part=(value-anchor)-compensation, next=sum+part; compensation=(next-sum)-part; sum=next; }
  return anchor+sum/values.length;
}
function norm(values: readonly number[]): number { let result=0; for (const x of values) result=Math.hypot(result,x); return result; }
function finiteAll(values: readonly number[]): boolean { return values.every(Number.isFinite); }
/** Canonical project records reject unsafe integer-valued binary64 numbers.
 * Keep every encodable item and identify each unavailable field explicitly. */
function canonicalRepresentation(result:OlsStatistics):OlsStatistics {
  const unsafe=(value:number|null)=>value!==null && Number.isInteger(value) && !Number.isSafeInteger(value);
  for (const coefficient of result.coefficients) {
    const unavailable:OlsUnavailableField[]=[];
    if (unsafe(coefficient.estimate)) { coefficient.estimate=null; coefficient.estimateReason="representation_unavailable"; unavailable.push("estimate"); }
    if (unsafe(coefficient.standardError)) { coefficient.standardError=null; unavailable.push("standardError"); }
    if (unsafe(coefficient.t)) { coefficient.t=null; unavailable.push("t"); }
    if (unsafe(coefficient.ci95.lower)) { coefficient.ci95.lower=null; unavailable.push("ci95.lower"); }
    if (unsafe(coefficient.ci95.upper)) { coefficient.ci95.upper=null; unavailable.push("ci95.upper"); }
    if (unavailable.some(field=>field!=="estimate")) coefficient.inferenceReason ??= "representation_unavailable";
    if (unavailable.length) coefficient.representationUnavailable=unavailable;
  }
  if (result.covariance) {
    if (result.covariance.some(row=>row.some(unsafe))) {
      result.covariance=result.covariance.map(row=>row.map(value=>unsafe(value) ? null : value));
      result.covarianceUndefinedReason="representation_unavailable";
    }
  }
  return result;
}
/** Rearrange scaling before multiplication, including subnormal user units. */
function scaledProduct(a:number,b:number,divisor:number):number {
  if (a===0 || b===0) return 0;
  const alternatives=[(a/divisor)*b,(b/divisor)*a,(a*b)/divisor];
  for (const value of alternatives) if (Number.isFinite(value) && value!==0) return value;
  const magnitude=Math.exp(Math.log(Math.abs(a))+Math.log(Math.abs(b))-Math.log(Math.abs(divisor)));
  return Number.isFinite(magnitude) && magnitude!==0 ? Math.sign(a)*Math.sign(b)*Math.sign(divisor)*magnitude : NaN;
}

export function computeOlsStatistics(rows: readonly OlsRow[], terms: readonly string[]): OlsStatistics {
  const n=rows.length, k=terms.length;
  if (k<2 || k>9 || terms[0]!=="intercept" || new Set(terms).size!==k || terms.slice(1).some(term=>!term.startsWith("field:") || term.length<=6)) throw new Error("invalid_ols_terms");
  if (rows.some(row=>row.x.length!==k-1)) throw new Error("invalid_ols_dimensions");
  if (rows.some(row=>!Number.isFinite(row.y) || !finiteAll(row.x))) return blank(terms,n,"non_finite_input");
  if (n<k) return blank(terms,n,"insufficient_sample");
  try {
    const y=rows.map(row=>row.y), yMean=mean(y), yScale=Math.max(...y.map(value=>Math.abs(value-yMean)));
    const means=Array.from({length:k-1},(_,j)=>mean(rows.map(row=>row.x[j] ?? NaN)));
    const scales=means.map((m,j)=>Math.max(...rows.map(row=>Math.abs((row.x[j] ?? NaN)-m))));
    if (![yMean,yScale,...means,...scales].every(Number.isFinite)) return blank(terms,n,"numerical_failure");
    if (scales.some(scale=>scale===0)) return blank(terms,n,"constant_predictor");
    const sy=yScale===0 ? 1 : yScale;
    const source=rows.map(row=>[1,...row.x.map((value,j)=>(value-(means[j] ?? 0))/(scales[j] ?? 1))]);
    const values=y.map(value=>(value-yMean)/sy);
    const matrix=source.map(row=>row.slice()), rhs=values.slice(), permutation=Array.from({length:k},(_,i)=>i), vectors:number[][]=[];
    const rankTolerance=32*Number.EPSILON*Math.max(n,k)*Math.sqrt(n);
    for (let col=0;col<k;col++) {
      let pivot=col, largest=-1;
      for (let candidate=col;candidate<k;candidate++) {
        const candidateNorm=norm(matrix.slice(col).map(row=>row[candidate] ?? NaN));
        if (candidateNorm>largest) { largest=candidateNorm; pivot=candidate; }
      }
      if (!Number.isFinite(largest)) return blank(terms,n,"numerical_failure");
      if (largest<=rankTolerance) return blank(terms,n,"rank_deficient");
      if (pivot!==col) {
        for (const row of matrix) { const a=row[col] ?? NaN; row[col]=row[pivot] ?? NaN; row[pivot]=a; }
        const a=permutation[col] ?? -1; permutation[col]=permutation[pivot] ?? -1; permutation[pivot]=a;
      }
      const column=matrix.slice(col).map(row=>row[col] ?? NaN), sign=(column[0] ?? 0)>=0 ? 1 : -1;
      column[0]=(column[0] ?? 0)+sign*largest;
      const length=norm(column), vector=column.map(value=>value/length);
      if (!Number.isFinite(length) || length===0 || !finiteAll(vector)) return blank(terms,n,"numerical_failure");
      vectors.push(vector);
      for (let j=col;j<k;j++) {
        let product=0; for (let i=col;i<n;i++) product+=(vector[i-col] ?? NaN)*(matrix[i]?.[j] ?? NaN);
        for (let i=col;i<n;i++) { const row=matrix[i]; if (!row) throw new Error("matrix"); row[j]=(row[j] ?? NaN)-2*(vector[i-col] ?? NaN)*product; }
      }
      let product=0; for (let i=col;i<n;i++) product+=(vector[i-col] ?? NaN)*(rhs[i] ?? NaN);
      for (let i=col;i<n;i++) rhs[i]=(rhs[i] ?? NaN)-2*(vector[i-col] ?? NaN)*product;
      const diagonal=matrix[col]; if (!diagonal) throw new Error("matrix"); diagonal[col]=-sign*largest;
      for (let i=col+1;i<n;i++) { const row=matrix[i]; if (!row) throw new Error("matrix"); row[col]=0; }
    }
    const inverse=Array.from({length:k},()=>Array<number>(k).fill(0));
    for (let col=0;col<k;col++) for (let i=k-1;i>=0;i--) {
      let value=i===col ? 1 : 0;
      for (let j=i+1;j<k;j++) value-=(matrix[i]?.[j] ?? NaN)*(inverse[j]?.[col] ?? NaN);
      const row=inverse[i]; if (!row) throw new Error("inverse"); row[col]=value/(matrix[i]?.[i] ?? NaN);
    }
    const rNorm=Math.max(...matrix.slice(0,k).map((row,i)=>row.slice(i,k).reduce((a,b)=>a+Math.abs(b),0)));
    const invNorm=Math.max(...inverse.map(row=>row.reduce((a,b)=>a+Math.abs(b),0)));
    if (!Number.isFinite(rNorm*invNorm)) return blank(terms,n,"numerical_failure");
    if (rNorm*invNorm>1e10) return blank(terms,n,"ill_conditioned");
    const pivotBeta=inverse.map(row=>row.reduce((sum,value,j)=>sum+value*(rhs[j] ?? NaN),0)), beta=Array<number>(k).fill(0);
    for (let j=0;j<k;j++) beta[permutation[j] ?? 0]=pivotBeta[j] ?? NaN;
    const slopes=beta.slice(1).map((value,j)=>scaledProduct(sy,value,scales[j] ?? NaN));
    const estimates=[yMean+sy*(beta[0] ?? NaN)-slopes.reduce((sum,value,j)=>sum+value*(means[j] ?? NaN),0),...slopes];
    if (!finiteAll(estimates)) return blank(terms,n,"numerical_failure");
    const residual=source.map((row,i)=>(values[i] ?? NaN)-row.reduce((sum,value,j)=>sum+value*(beta[j] ?? NaN),0));
    const residualNorm=norm(residual), totalNorm=norm(values), df=n-k;
    if (!finiteAll([residualNorm,totalNorm])) return blank(terms,n,"numerical_failure");
    const rsquared=totalNorm===0 ? null : 1-(residualNorm/totalNorm)**2;
    const adjusted=rsquared===null || df===0 ? null : 1-(1-rsquared)*(n-1)/df;
    const fitUndefinedReason=totalNorm===0 ? "constant_outcome" : df===0 ? "insufficient_residual_degrees_of_freedom" : null;
    if ((rsquared!==null && !Number.isFinite(rsquared)) || (adjusted!==null && !Number.isFinite(adjusted))) return blank(terms,n,"numerical_failure");
    const result: OlsStatistics={schemaVersion:"1.0.0",algorithm:"sestina-ols-hc3/1.0.0",status:"estimable",reason:null,n,k,degreesOfFreedom:df,rSquared:rsquared,adjustedRSquared:adjusted,fitUndefinedReason,covariance:null,covarianceUndefinedReason:null,coefficients:terms.map((termId,j)=>({termId,estimate:estimates[j] ?? null,estimateReason:null,standardError:null,t:null,pTwoSided:null,log10PTwoSided:null,pValueStatus:"not_estimable",ci95:{lower:null,upper:null},inferenceReason:null}))};
    const unavailable=(reason:"insufficient_residual_degrees_of_freedom"|"perfect_fit"|"near_unit_leverage"|"numerical_failure")=>{ for (const coefficient of result.coefficients) coefficient.inferenceReason=reason; if (result.covariance===null && result.covarianceUndefinedReason===null) result.covarianceUndefinedReason=reason; return canonicalRepresentation(result); };
    if (df===0) return unavailable("insufficient_residual_degrees_of_freedom");
    // Below this bound, cancellation prevents reliable HC3 residuals.
    if (residualNorm<=64*Number.EPSILON*Math.max(n,k)*Math.max(totalNorm,1)) return unavailable("perfect_fit");
    const q:number[][]=Array.from({length:n},(_,i)=>Array.from({length:k},(_,j)=>i===j ? 1 : 0));
    for (let col=k-1;col>=0;col--) {
      const vector=vectors[col]; if (!vector) throw new Error("vector");
      for (let j=0;j<k;j++) {
        let product=0; for (let i=col;i<n;i++) product+=(vector[i-col] ?? NaN)*(q[i]?.[j] ?? NaN);
        for (let i=col;i<n;i++) { const row=q[i]; if (!row) throw new Error("q"); row[j]=(row[j] ?? NaN)-2*(vector[i-col] ?? NaN)*product; }
      }
    }
    const leverages=q.map(row=>row.reduce((sum,value)=>sum+value*value,0));
    if (!finiteAll(leverages) || leverages.some(value=>value>1+1e-10)) return unavailable("numerical_failure");
    if (leverages.some(value=>1-value<=1e-10)) return unavailable("near_unit_leverage");
    const errors=Array<number>(k).fill(0), weighted:number[][]=[];
    for (let i=0;i<n;i++) {
      const influences=Array<number>(k).fill(0);
      for (let j=0;j<k;j++) {
        let value=0; for (let h=0;h<k;h++) value+=(inverse[j]?.[h] ?? NaN)*(q[i]?.[h] ?? NaN);
        influences[permutation[j] ?? 0]=value;
      }
      const factor=(residual[i] ?? NaN)/(1-(leverages[i] ?? NaN));
      const slopeWeights=influences.slice(1).map((value,j)=>scaledProduct(sy,factor*value,scales[j] ?? NaN));
      const interceptWeight=scaledProduct(sy,factor*(influences[0] ?? NaN),1)-slopeWeights.reduce((sum,value,j)=>sum+value*(means[j] ?? NaN),0);
      const weights=[interceptWeight,...slopeWeights]; weighted.push(weights);
      for (let j=0;j<k;j++) errors[j]=Math.hypot(errors[j] ?? NaN,weights[j] ?? NaN);
    }
    if (!finiteAll(errors)) result.covarianceUndefinedReason="numerical_failure";
    else {
      const covariance=Array.from({length:k},()=>Array<number>(k).fill(0));
      let representable=true;
      for (let j=0;j<k;j++) for (let h=0;h<=j;h++) {
        const left=errors[j] ?? NaN, right=errors[h] ?? NaN;
        let correlation=0, compensation=0;
        if (left!==0 && right!==0) for (const weight of weighted) {
          const part=((weight[j] ?? NaN)/left)*((weight[h] ?? NaN)/right)-compensation, next=correlation+part;
          compensation=(next-correlation)-part; correlation=next;
        }
        const value=(correlation*left)*right;
        if (!Number.isFinite(value) || (correlation!==0 && value===0)) representable=false;
        const row=covariance[j], other=covariance[h]; if (!row || !other) throw new Error("covariance"); row[h]=value; other[j]=value;
      }
      if (representable) result.covariance=covariance; else result.covarianceUndefinedReason="unrepresentable";
    }
    let critical:number;
    try { critical=critical95(df); }
    catch { return unavailable("numerical_failure"); }
    for (let j=0;j<k;j++) {
      const coefficient=result.coefficients[j], se=errors[j], estimate=estimates[j];
      if (!coefficient || se===undefined || estimate===undefined) throw new Error("coefficient");
      if (!Number.isFinite(se)) { coefficient.inferenceReason="numerical_failure"; continue; }
      coefficient.standardError=se;
      if (se===0) { coefficient.inferenceReason="zero_standard_error"; continue; }
      let logP:number;
      try { logP=logTwoSidedP(estimate===0 ? -Infinity : Math.log(Math.abs(estimate))-Math.log(se),df); }
      catch { coefficient.inferenceReason="numerical_failure"; continue; }
      const t=estimate/se, log10=logP/Math.LN10;
      const p=Math.exp(logP), margin=critical*se, lower=estimate-margin, upper=estimate+margin;
      if (!Number.isFinite(log10) || p>1 || p<0) { coefficient.inferenceReason="numerical_failure"; continue; }
      coefficient.log10PTwoSided=log10; coefficient.pTwoSided=p===0 ? null : p; coefficient.pValueStatus=p===0 ? "underflow" : "available";
      if (Number.isFinite(t)) coefficient.t=t; else coefficient.inferenceReason="t_out_of_range";
      if (Number.isFinite(lower) && Number.isFinite(upper) && lower!==upper) coefficient.ci95={lower,upper};
      else coefficient.inferenceReason ??= "interval_unrepresentable";
    }
    return canonicalRepresentation(result);
  } catch { return blank(terms,n,"numerical_failure"); }
}

/** Frozen standard-library-only implementation. It reads and validates raw
 * selected columns; complete-case exclusion is never a coercion to zero. */
export function createLegacyOlsPythonScript(method: OlsScriptMethod): string {
  const header=`# Sestina ols-hc3/1.0.0\n# OLS with intercept, HC3 and approximate two-sided Student-t inference (df=n-k).\n# Independence is an explicit researcher assumption; HC3 does not establish causality.\nimport csv, json, math, pathlib, re, sys\nMETHOD = json.loads(${JSON.stringify(JSON.stringify(method))})\n`;
  return header+String.raw`
VARIABLES = METHOD["variables"]
MARKERS = METHOD["preparation"]["missingMarkers"]
NUMBER = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$")
EPSILON = 2.220446049250313e-16

class NumericUnderflow:
    pass

def decimal_underflows(token,number):
    mantissa=token.lower().split("e",1)[0]
    return number==0 and any(digit in "123456789" for digit in mantissa)

def json_decimal(token):
    number=float(token)
    return NumericUnderflow() if decimal_underflows(token,number) else number

def json_object(pairs):
    result={}
    for key,value in pairs:
        if key in result: raise ValueError("duplicate_json_field")
        result[key]=value
    return result

def read_data(path):
    content = pathlib.Path(path).read_text(encoding="utf-8-sig")
    if len(content.encode("utf-8")) > 2097152: raise ValueError("input_limit_exceeded")
    if str(path).lower().endswith(".csv"):
        import io
        reader = csv.DictReader(io.StringIO(content, newline=""), strict=True)
        columns = reader.fieldnames
        if not columns or len(columns) > 128 or any(not field or len(field) > 128 for field in columns) or len(set(columns)) != len(columns): raise ValueError("invalid_dataset")
        records = list(reader)
        if any(None in row or any(row.get(field) is None for field in columns) for row in records): raise ValueError("invalid_dataset")
    else:
        records = json.loads(content,parse_float=json_decimal,object_pairs_hook=json_object)
        if isinstance(records, dict):
            if set(records) != {"rows"}: raise ValueError("invalid_dataset")
            records = records["rows"]
        columns = None
    if not isinstance(records, list): raise ValueError("invalid_dataset")
    if len(records) > 10000: raise ValueError("row_limit_exceeded")
    if any(not isinstance(row, dict) or len(row) > 128 for row in records): raise ValueError("invalid_dataset")
    if columns is None: columns = {field for row in records for field in row}
    if len(columns) > 128: raise ValueError("column_limit_exceeded")
    return records, set(columns)

def parse_numeric(field, value, row_number):
    if isinstance(value,NumericUnderflow): raise ValueError(f"numeric_underflow: record {row_number}, field {field}")
    if value is None or value == "" or (isinstance(value, str) and value in MARKERS.get(field, [])): return None
    if isinstance(value, bool): raise ValueError(f"invalid_dataset: record {row_number}, field {field}")
    if isinstance(value, (int, float)): number = float(value)
    elif isinstance(value, str) and NUMBER.fullmatch(value):
        number = float(value)
        if decimal_underflows(value,number): raise ValueError(f"numeric_underflow: record {row_number}, field {field}")
    else: raise ValueError(f"invalid_dataset: record {row_number}, field {field}")
    if not math.isfinite(number): raise ValueError(f"invalid_dataset: record {row_number}, field {field}")
    return number

# Adapted from jStat 1.9.6 special.js, https://github.com/jstat/jstat/blob/1.9.6/src/special.js
# Copyright (c) 2013 jStat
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
def log_gamma(x):
    coefficients = [76.18009172947146,-86.50532032941678,24.01409824083091,-1.231739572450155,0.001208650973866179,-0.000005395239384953]
    y, temp, series = x, x+5.5, 1.000000000190015
    temp -= (x+0.5)*math.log(temp)
    for coefficient in coefficients:
        y += 1
        series += coefficient/y
    return math.log(2.5066282746310007*series/x)-temp

def beta_fraction(x, a, b):
    minimum, qab, qap, qam = 1e-300, a+b, a+1, a-1
    c, d = 1.0, 1-qab*x/qap
    if abs(d)<minimum: d=minimum
    d=1/d
    h=d
    for m in range(1,10001):
        twice=2*m
        aa=m*(b-m)*x/((qam+twice)*(a+twice))
        d=1+aa*d
        if abs(d)<minimum: d=minimum
        c=1+aa/c
        if abs(c)<minimum: c=minimum
        d=1/d
        h*=d*c
        aa=-(a+m)*(qab+m)*x/((a+twice)*(qap+twice))
        d=1+aa*d
        if abs(d)<minimum: d=minimum
        c=1+aa/c
        if abs(c)<minimum: c=minimum
        d=1/d
        delta=d*c
        h*=delta
        if abs(delta-1)<3e-15: return h
    raise ArithmeticError("beta_not_converged")

def log_beta_i(log_x,a,b):
    if log_x == -math.inf: return -math.inf
    x=math.exp(log_x)
    if x>=1: return 0.0
    common=log_gamma(a+b)-log_gamma(a)-log_gamma(b)+a*log_x+b*math.log1p(-x)
    if x<(a+1)/(a+b+2): return common+math.log(beta_fraction(x,a,b))-math.log(a)
    complement=common+math.log(beta_fraction(1-x,b,a))-math.log(b)
    return math.log1p(-math.exp(complement))

def log_two_sided_p(log_abs_t, df):
    if log_abs_t == -math.inf: return 0.0
    if log_abs_t<0:
        square=math.exp(2*log_abs_t)
        x=square/(df+square)
        if x==0: return 0.0
        return math.log1p(-math.exp(log_beta_i(math.log(x),0.5,df/2)))
    log_ratio=2*log_abs_t-math.log(df)
    log_x=-log_ratio if log_ratio>700 else -math.log1p(math.exp(log_ratio))
    return log_beta_i(log_x,df/2,0.5)

def critical_95(df):
    lo, hi, target = 0.0, 1.0, math.log(0.05)
    while log_two_sided_p(math.log(hi),df)>target:
        hi*=2
        if not math.isfinite(hi): raise ArithmeticError("critical_out_of_range")
    for _ in range(100):
        mid=(lo+hi)/2
        if log_two_sided_p(math.log(mid),df)>target: lo=mid
        else: hi=mid
    return (lo+hi)/2

def blank(terms,n,reason):
    return dict(schemaVersion="1.0.0",algorithm="sestina-ols-hc3/1.0.0",status="not_estimable",reason=reason,n=n,k=len(terms),degreesOfFreedom=None,rSquared=None,adjustedRSquared=None,fitUndefinedReason="not_estimable",covariance=None,covarianceUndefinedReason="not_estimable",coefficients=[dict(termId=term,estimate=None,estimateReason=reason,standardError=None,t=None,pTwoSided=None,log10PTwoSided=None,pValueStatus="not_estimable",ci95=dict(lower=None,upper=None),inferenceReason=None) for term in terms])

def mean(values):
    anchor=values[0]
    total=compensation=0.0
    for value in values:
        part=(value-anchor)-compensation
        next_value=total+part
        compensation=(next_value-total)-part
        total=next_value
    return anchor+total/len(values)

def norm(values):
    result=0.0
    for value in values: result=math.hypot(result,value)
    return result

def scaled_product(a,b,divisor):
    if a==0 or b==0: return 0.0
    alternatives=[(a/divisor)*b,(b/divisor)*a,(a*b)/divisor]
    for value in alternatives:
        if math.isfinite(value) and value!=0: return value
    try: magnitude=math.exp(math.log(abs(a))+math.log(abs(b))-math.log(abs(divisor)))
    except (ArithmeticError, ValueError): return math.nan
    return math.copysign(magnitude,a*b*divisor) if math.isfinite(magnitude) and magnitude!=0 else math.nan

def compute(rows,terms):
    n,k=len(rows),len(terms)
    if k<2 or k>9 or terms[0]!="intercept" or len(set(terms))!=k or any(not term.startswith("field:") or len(term)<=6 for term in terms[1:]): raise ValueError("invalid_ols_terms")
    if any(len(row["x"])!=k-1 for row in rows): raise ValueError("invalid_ols_dimensions")
    if any(not math.isfinite(row["y"]) or any(not math.isfinite(x) for x in row["x"]) for row in rows): return blank(terms,n,"non_finite_input")
    if n<k: return blank(terms,n,"insufficient_sample")
    try:
        y=[row["y"] for row in rows]
        y_mean=mean(y)
        y_scale=max(abs(value-y_mean) for value in y)
        means=[mean([row["x"][j] for row in rows]) for j in range(k-1)]
        scales=[max(abs(row["x"][j]-m) for row in rows) for j,m in enumerate(means)]
        if not all(math.isfinite(value) for value in [y_mean,y_scale,*means,*scales]): return blank(terms,n,"numerical_failure")
        if any(scale==0 for scale in scales): return blank(terms,n,"constant_predictor")
        sy=1.0 if y_scale==0 else y_scale
        source=[[1.0,*[(value-means[j])/scales[j] for j,value in enumerate(row["x"])]] for row in rows]
        values=[(value-y_mean)/sy for value in y]
        matrix=[row[:] for row in source]
        rhs=values[:]
        permutation=list(range(k))
        vectors=[]
        rank_tolerance=32*EPSILON*max(n,k)*math.sqrt(n)
        for col in range(k):
            pivot,largest=col,-1.0
            for candidate in range(col,k):
                candidate_norm=norm([matrix[i][candidate] for i in range(col,n)])
                if candidate_norm>largest: largest,pivot=candidate_norm,candidate
            if not math.isfinite(largest): return blank(terms,n,"numerical_failure")
            if largest<=rank_tolerance: return blank(terms,n,"rank_deficient")
            if pivot!=col:
                for row in matrix: row[col],row[pivot]=row[pivot],row[col]
                permutation[col],permutation[pivot]=permutation[pivot],permutation[col]
            column=[matrix[i][col] for i in range(col,n)]
            sign=1 if column[0]>=0 else -1
            column[0]+=sign*largest
            length=norm(column)
            vector=[value/length for value in column]
            if not math.isfinite(length) or length==0 or any(not math.isfinite(value) for value in vector): return blank(terms,n,"numerical_failure")
            vectors.append(vector)
            for j in range(col,k):
                product=0.0
                for i in range(col,n): product+=vector[i-col]*matrix[i][j]
                for i in range(col,n): matrix[i][j]-=2*vector[i-col]*product
            product=0.0
            for i in range(col,n): product+=vector[i-col]*rhs[i]
            for i in range(col,n): rhs[i]-=2*vector[i-col]*product
            matrix[col][col]=-sign*largest
            for i in range(col+1,n): matrix[i][col]=0.0
        inverse=[[0.0]*k for _ in range(k)]
        for col in range(k):
            for i in range(k-1,-1,-1):
                value=1.0 if i==col else 0.0
                for j in range(i+1,k): value-=matrix[i][j]*inverse[j][col]
                inverse[i][col]=value/matrix[i][i]
        r_norm=max(sum(abs(matrix[i][j]) for j in range(i,k)) for i in range(k))
        inv_norm=max(sum(abs(value) for value in row) for row in inverse)
        if not math.isfinite(r_norm*inv_norm): return blank(terms,n,"numerical_failure")
        if r_norm*inv_norm>1e10: return blank(terms,n,"ill_conditioned")
        pivot_beta=[]
        for row in inverse:
            value=0.0
            for j,item in enumerate(row): value+=item*rhs[j]
            pivot_beta.append(value)
        beta=[0.0]*k
        for j in range(k): beta[permutation[j]]=pivot_beta[j]
        slopes=[scaled_product(sy,value,scales[j]) for j,value in enumerate(beta[1:])]
        slope_offset=0.0
        for j,value in enumerate(slopes): slope_offset+=value*means[j]
        estimates=[y_mean+sy*beta[0]-slope_offset,*slopes]
        if not all(math.isfinite(value) for value in estimates): return blank(terms,n,"numerical_failure")
        residual=[]
        for i,row in enumerate(source):
            fitted=0.0
            for j,value in enumerate(row): fitted+=value*beta[j]
            residual.append(values[i]-fitted)
        residual_norm,total_norm,df=norm(residual),norm(values),n-k
        if not all(math.isfinite(value) for value in (residual_norm,total_norm)): return blank(terms,n,"numerical_failure")
        rsquared=None if total_norm==0 else 1-(residual_norm/total_norm)**2
        adjusted=None if rsquared is None or df==0 else 1-(1-rsquared)*(n-1)/df
        fit_reason="constant_outcome" if total_norm==0 else "insufficient_residual_degrees_of_freedom" if df==0 else None
        if (rsquared is not None and not math.isfinite(rsquared)) or (adjusted is not None and not math.isfinite(adjusted)): return blank(terms,n,"numerical_failure")
        result=dict(schemaVersion="1.0.0",algorithm="sestina-ols-hc3/1.0.0",status="estimable",reason=None,n=n,k=k,degreesOfFreedom=df,rSquared=rsquared,adjustedRSquared=adjusted,fitUndefinedReason=fit_reason,covariance=None,covarianceUndefinedReason=None,coefficients=[dict(termId=term,estimate=estimates[j],estimateReason=None,standardError=None,t=None,pTwoSided=None,log10PTwoSided=None,pValueStatus="not_estimable",ci95=dict(lower=None,upper=None),inferenceReason=None) for j,term in enumerate(terms)])
        def unavailable(reason):
            for coefficient in result["coefficients"]: coefficient["inferenceReason"]=reason
            if result["covariance"] is None and result["covarianceUndefinedReason"] is None: result["covarianceUndefinedReason"]=reason
            return result
        if df==0: return unavailable("insufficient_residual_degrees_of_freedom")
        if residual_norm<=64*EPSILON*max(n,k)*max(total_norm,1): return unavailable("perfect_fit")
        q=[[1.0 if i==j else 0.0 for j in range(k)] for i in range(n)]
        for col in range(k-1,-1,-1):
            vector=vectors[col]
            for j in range(k):
                product=0.0
                for i in range(col,n): product+=vector[i-col]*q[i][j]
                for i in range(col,n): q[i][j]-=2*vector[i-col]*product
        leverages=[sum(value*value for value in row) for row in q]
        if any(not math.isfinite(value) or value>1+1e-10 for value in leverages): return unavailable("numerical_failure")
        if any(1-value<=1e-10 for value in leverages): return unavailable("near_unit_leverage")
        errors=[0.0]*k
        weighted=[]
        for i in range(n):
            influences=[0.0]*k
            for j in range(k):
                value=0.0
                for h in range(k): value+=inverse[j][h]*q[i][h]
                influences[permutation[j]]=value
            factor=residual[i]/(1-leverages[i])
            slope_weights=[scaled_product(sy,factor*value,scales[j]) for j,value in enumerate(influences[1:])]
            slope_offset=0.0
            for j,value in enumerate(slope_weights): slope_offset+=value*means[j]
            weights=[scaled_product(sy,factor*influences[0],1.0)-slope_offset,*slope_weights]
            weighted.append(weights)
            for j in range(k): errors[j]=math.hypot(errors[j],weights[j])
        if any(not math.isfinite(value) for value in errors): result["covarianceUndefinedReason"]="numerical_failure"
        else:
            covariance=[[0.0]*k for _ in range(k)]
            representable=True
            for j in range(k):
                for h in range(j+1):
                    left,right=errors[j],errors[h]
                    correlation=compensation=0.0
                    if left!=0 and right!=0:
                        for weight in weighted:
                            part=(weight[j]/left)*(weight[h]/right)-compensation
                            next_value=correlation+part
                            compensation=(next_value-correlation)-part
                            correlation=next_value
                    value=(correlation*left)*right
                    if not math.isfinite(value) or (correlation!=0 and value==0): representable=False
                    covariance[j][h]=covariance[h][j]=value
            if representable: result["covariance"]=covariance
            else: result["covarianceUndefinedReason"]="unrepresentable"
        try: critical=critical_95(df)
        except (ArithmeticError, ValueError, OverflowError): return unavailable("numerical_failure")
        for j,coefficient in enumerate(result["coefficients"]):
            se,estimate=errors[j],estimates[j]
            if not math.isfinite(se): coefficient["inferenceReason"]="numerical_failure"; continue
            coefficient["standardError"]=se
            if se==0: coefficient["inferenceReason"]="zero_standard_error"; continue
            t=estimate/se
            try: log_p=log_two_sided_p(-math.inf if estimate==0 else math.log(abs(estimate))-math.log(se),df)
            except (ArithmeticError, ValueError, OverflowError): coefficient["inferenceReason"]="numerical_failure"; continue
            log10=log_p/math.log(10)
            p=math.exp(log_p)
            margin=critical*se
            lower,upper=estimate-margin,estimate+margin
            if not math.isfinite(log10) or p>1 or p<0: coefficient["inferenceReason"]="numerical_failure"; continue
            coefficient["log10PTwoSided"]=log10
            coefficient["pTwoSided"]=None if p==0 else p
            coefficient["pValueStatus"]="underflow" if p==0 else "available"
            if math.isfinite(t): coefficient["t"]=t
            else: coefficient["inferenceReason"]="t_out_of_range"
            if math.isfinite(lower) and math.isfinite(upper) and lower!=upper: coefficient["ci95"]={"lower":lower,"upper":upper}
            elif coefficient["inferenceReason"] is None: coefficient["inferenceReason"]="interval_unrepresentable"
        return result
    except (ArithmeticError, ValueError, OverflowError):
        return blank(terms,n,"numerical_failure")

def analyze(path):
    records,columns=read_data(path)
    fields=[VARIABLES["outcome"],*VARIABLES["predictors"]]
    all_fields=fields+([] if VARIABLES["subject"] is None else [VARIABLES["subject"]])
    if len(set(all_fields))!=len(all_fields) or any(field not in columns for field in all_fields): raise ValueError("invalid_dataset: field mapping")
    complete=[]
    for index,row in enumerate(records,1):
        if VARIABLES["subject"] is not None and isinstance(row.get(VARIABLES["subject"]),NumericUnderflow): raise ValueError(f"numeric_underflow: record {index}, field {VARIABLES['subject']}")
        values=[parse_numeric(field,row.get(field),index) for field in fields]
        if all(value is not None for value in values): complete.append(dict(y=values[0],x=values[1:]))
    terms=["intercept",*["field:"+field for field in VARIABLES["predictors"]]]
    return dict(schemaVersion="1.0.0",methodId="ols-hc3",methodVersion="1.0.0",inputRows=len(records),processedRows=len(records),unprocessedRows=0,excludedRows=len(records)-len(complete),ols=compute(complete,terms))

if __name__ == "__main__":
    if len(sys.argv) != 3: raise SystemExit("Usage: python analysis.py input.json|input.csv result.json")
    output=json.dumps(analyze(sys.argv[1]),ensure_ascii=False,indent=2,allow_nan=False)
    if len(output.encode("utf-8"))>1048576: raise ValueError("output_limit_exceeded")
    with open(sys.argv[2], "x", encoding="utf-8") as destination: destination.write(output+"\n")
`;
}

/** Preserve the original script byte-for-byte for existing execution proofs.
 * New Jobs add a separate final representation pass before JSON output. */
export function createOlsPythonScript(method: OlsScriptMethod, otherMethod?: OlsScriptMethod): string {
  const legacy=createLegacyOlsPythonScript(method);
  const representation=String.raw`
def canonical_representation(model):
    def unsafe(value):
        return value is not None and isinstance(value,(int,float)) and value==math.trunc(value) and abs(value)>9007199254740991
    for coefficient in model["coefficients"]:
        unavailable=[]
        if unsafe(coefficient["estimate"]):
            coefficient["estimate"]=None
            coefficient["estimateReason"]="representation_unavailable"
            unavailable.append("estimate")
        if unsafe(coefficient["standardError"]):
            coefficient["standardError"]=None
            unavailable.append("standardError")
        if unsafe(coefficient["t"]):
            coefficient["t"]=None
            unavailable.append("t")
        if unsafe(coefficient["ci95"]["lower"]):
            coefficient["ci95"]["lower"]=None
            unavailable.append("ci95.lower")
        if unsafe(coefficient["ci95"]["upper"]):
            coefficient["ci95"]["upper"]=None
            unavailable.append("ci95.upper")
        if any(field!="estimate" for field in unavailable) and coefficient["inferenceReason"] is None: coefficient["inferenceReason"]="representation_unavailable"
        if unavailable: coefficient["representationUnavailable"]=unavailable
    if model["covariance"] is not None:
        unavailable=False
        for row in model["covariance"]:
            for index,value in enumerate(row):
                if unsafe(value):
                    row[index]=None
                    unavailable=True
        if unavailable: model["covarianceUndefinedReason"]="representation_unavailable"
    return model

`;
  const anchor="def analyze(path):", final="ols=compute(complete,terms))";
  if (!legacy.includes(anchor) || !legacy.includes(final)) throw new Error("ols_legacy_script_mismatch");
  let result = legacy.replace(anchor,`${representation}${anchor}`).replace(final,"ols=canonical_representation(compute(complete,terms)))");
  if (!otherMethod) return result;
  const read = "def parse_numeric(field, value, row_number):";
  const oldComplete = '        if all(value is not None for value in values): complete.append(dict(y=values[0],x=values[1:]))';
  if (!result.includes(read) || !result.includes(oldComplete)) throw new Error("ols_common_script_mismatch");
  result = result.replace(read,'def parse_numeric(field, value, row_number, markers=MARKERS):')
    .replace('value in MARKERS.get(field, [])', 'value in markers.get(field, [])');
  result = result.replace(anchor, `OTHER_METHOD = json.loads(${JSON.stringify(JSON.stringify(otherMethod))})\n\n${anchor}`)
    .replace(oldComplete, String.raw`        other_variables=OTHER_METHOD["variables"]
        other_fields=[other_variables["outcome"],*other_variables["predictors"]]
        if any(field not in columns for field in other_fields): raise ValueError("invalid_dataset: other field mapping")
        if other_variables["subject"] is not None and isinstance(row.get(other_variables["subject"]),NumericUnderflow): raise ValueError(f"numeric_underflow: record {index}, field {other_variables['subject']}")
        other_values=[parse_numeric(field,row.get(field),index,OTHER_METHOD["preparation"]["missingMarkers"]) for field in other_fields]
        if all(value is not None for value in values) and all(value is not None for value in other_values): complete.append(dict(y=values[0],x=values[1:]))`);
  return result;
}
