import type { ChemicalPropertiesResultWindowApi } from '../../../packages/core/src/components/dialogs/chemicalPropertiesResultWindowApi'

declare global {
  interface Window {
    /** 只有基本属性只读窗的专用 preload 会注入；主窗中为 undefined。 */
    propertiesResultApi?: ChemicalPropertiesResultWindowApi
  }
}

export {}
