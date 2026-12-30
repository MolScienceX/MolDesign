import type { UiLocale } from '../../../../../shared/i18n'
import type { ChemicalPropertiesState } from '../../ketcher/chemicalPropertiesRequest'

/** 基本属性独立只读窗与主进程之间的最小契约。 */
export interface ChemicalPropertiesResultWindowInit {
  windowId: number
  state: ChemicalPropertiesState | null
  locale: UiLocale
}

export interface ChemicalPropertiesResultWindowApi {
  getInit(): Promise<ChemicalPropertiesResultWindowInit | null>
  onState(listener: (state: ChemicalPropertiesState) => void): () => void
  minimize(): Promise<void>
  maximize(): Promise<void>
  close(): Promise<void>
}
