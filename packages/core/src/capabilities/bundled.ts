/**
 * The statements tricc publishes, shipped with the editor (feature/20261217-output-strategies.md
 * §1.2): the Export to list is never empty, even without a package registry. Ticking an output
 * whose statement is not in the project yet adds this copy (`withStatement`, source `npm`).
 */
import xlsform from '@tricc/capabilities-xlsform/statement.json' with { type: 'json' }
import xlsformCdss from '@tricc/capabilities-xlsform-cdss/statement.json' with { type: 'json' }
import xlsformCht from '@tricc/capabilities-xlsform-cht/statement.json' with { type: 'json' }
import xlsformChtHf from '@tricc/capabilities-xlsform-cht-hf/statement.json' with { type: 'json' }
import fhir from '@tricc/capabilities-fhir/statement.json' with { type: 'json' }
import opensrp from '@tricc/capabilities-opensrp/statement.json' with { type: 'json' }
import html from '@tricc/capabilities-html/statement.json' with { type: 'json' }
import openmrs from '@tricc/capabilities-openmrs/statement.json' with { type: 'json' }
import dhis2 from '@tricc/capabilities-dhis2/statement.json' with { type: 'json' }
import type { Statement } from './statement.js'

const BUNDLED = [
  xlsform,
  xlsformCdss,
  xlsformCht,
  xlsformChtHf,
  fhir,
  opensrp,
  html,
  openmrs,
  dhis2,
] as unknown as Statement[]

/** tricc's statements as shipped with the editor, parents first; a fresh copy each call. */
export function bundledStatements(): Statement[] {
  return BUNDLED.map((s) => structuredClone(s))
}
