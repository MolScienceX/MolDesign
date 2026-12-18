import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ChemicalPropertiesResult, type ChemicalPropertiesResultProps } from '../../../packages/core/src/components/dialogs/ChemicalPropertiesResult'
export { viewSamples } from '../../fixtures/chemicalPropertiesView'

export function mountPropertiesView(container: HTMLElement, initial: ChemicalPropertiesResultProps) {
  const root = createRoot(container)
  const render = (props: ChemicalPropertiesResultProps) => flushSync(() => root.render(<ChemicalPropertiesResult {...props} />))
  render(initial)
  return { render, unmount: () => flushSync(() => root.unmount()) }
}
