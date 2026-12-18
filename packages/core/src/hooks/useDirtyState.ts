import { useEffect, useState } from 'react'
import { documentService, type DocumentState } from '../services/document/documentService'

export function useDirtyState(): DocumentState {
  const [state, setState] = useState(documentService.getState())
  useEffect(() => documentService.subscribe(setState), [])
  return state
}
