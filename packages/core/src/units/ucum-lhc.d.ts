/** The parts of `@lhncbc/ucum-lhc` that `units/ucum.ts` uses (the package ships no types). */
declare module '@lhncbc/ucum-lhc' {
  namespace ucumPkg {
    interface UnitRef {
      code: string
      name: string
      guidance?: string | null
    }
    interface ValidateResult {
      status: 'valid' | 'invalid' | 'error'
      ucumCode: string | null
      unit?: UnitRef
      msg: string[]
      suggestions?: { msg: string; invalidUnit: string; units: [string, string, string?][] }[]
    }
    interface ConvertResult {
      status: 'succeeded' | 'failed' | 'error'
      toVal: number | null
      msg: string[]
    }
    interface UcumUtils {
      validateUnitString(code: string, suggest?: boolean): ValidateResult
      convertUnitTo(from: string, value: number, to: string): ConvertResult
      checkSynonyms(text: string): { status: string; units?: UnitRef[]; msg?: string }
    }
  }
  type UcumUtils = ucumPkg.UcumUtils
  /** By name where the CommonJS exports are detected (Vite), on `default` where not. */
  export const UcumLhcUtils: { getInstance(): ucumPkg.UcumUtils } | undefined
  const ucumPkg: { UcumLhcUtils: { getInstance(): ucumPkg.UcumUtils } }
  export default ucumPkg
  export type { UcumUtils }
}
