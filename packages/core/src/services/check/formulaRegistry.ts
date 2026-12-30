interface Description {
  readonly id: string
  readonly input: string
  readonly output: readonly string[]
  readonly effect: 'read-only'
  /** 调用范围。当前只登记本地功能，不能转发到网络。 */
  readonly environment: 'local'
  /** 执行所需的最低环境，依次为无页面、需要页面、需要编辑器。 */
  readonly execution: 'no-page' | 'page' | 'editor'
  readonly authorization: 'one-selection-once'
}

// Only the host owns this object. Neither the caller nor the calculator receives it.
export interface FormulaGrant {
  readonly ket: string
  readonly signal: AbortSignal
  current(): boolean
  release(): void
}

type Fields = Readonly<Record<string, string>>
type Authorize<P> = (permission: P, task: AbortSignal) => FormulaGrant | null
type Calculate<P, R> = (ket: string, signal: AbortSignal, request: P) => Promise<R>
type Status = 'denied' | 'unavailable' | 'delivered' | 'cancelled' | 'revoked' | 'timeout' | 'failed'

function rejected(status: Status) {
  return { completion: Promise.resolve(status), stopped: Promise.resolve(), cancel() {} }
}

// Internal read-only operations only. Each registration owns its policy and allowed fields.
export function createProjectedRegistry<Permission, Raw, Result>(project: (raw: Raw, spec: Description) => Result) {
  const consumed = new WeakSet<FormulaGrant>()
  const entries = new Map<string, { description: Description; authorize: Authorize<Permission>; calculate: Calculate<Permission, Raw> }>()

  function register(spec: Description, authorize: Authorize<Permission>, calculate: Calculate<Permission, Raw>) {
    if (entries.has(spec.id)) throw new Error('Duplicate ' + spec.id)
    const description = Object.freeze({ ...spec, output: Object.freeze([...spec.output]) })
    entries.set(description.id, { description, authorize, calculate })
  }

  function lookup(id: string) {
    return entries.get(id)?.description
  }

  function invoke(id: string, permission: Permission, deliver: (result: Result) => void, timeoutMs = 30_000) {
    const entry = entries.get(id)
    if (!entry) return rejected('unavailable')
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 30_000) return rejected('denied')
    const { calculate, description, authorize } = entry
    const controller = new AbortController()
    const grant = authorize(permission, controller.signal)
    if (!grant || consumed.has(grant)) return rejected('denied')
    consumed.add(grant)

    const lifetime = grant.signal
    const deadline = performance.now() + timeoutMs
    let complete!: (status: Status) => void
    const completion = new Promise<Status>(resolve => { complete = resolve })
    let finished = false
    function finish(status: Status) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      lifetime.removeEventListener('abort', revoke)
      if (status !== 'delivered') controller.abort()
      complete(status)
    }
    const revoke = () => finish('revoked')
    const timer = setTimeout(() => finish('timeout'), timeoutMs)
    grant.signal.addEventListener('abort', revoke)

    const stopped = (async () => {
      try {
        if (grant.signal.aborted || !grant.current()) return finish('denied')
        if (performance.now() >= deadline) return finish('timeout')
        const raw = await calculate(grant.ket, controller.signal, permission)
        if (finished) return
        const fields = project(raw, description)
        if (!grant.current() || grant.signal.aborted) return finish('revoked')
        // A synchronous engine can block the timer. Check elapsed time before publication too.
        if (performance.now() >= deadline) return finish('timeout')
        deliver(fields)
        finish('delivered')
      } catch {
        finish('failed')
      } finally {
        grant.release()
      }
    })()
    return { completion, stopped, cancel: () => finish('cancelled') }
  }
  return { register, lookup, invoke }
}

export function createReadOnlyRegistry<Permission>() {
  return createProjectedRegistry<Permission, Fields, Fields>((raw, description) => {
    return Object.freeze(Object.fromEntries(description.output.map(key => {
      const value = raw[key]
      if (!Object.hasOwn(raw, key) || typeof value !== 'string' || !value) throw new Error('Missing field')
      return [key, value]
    })))
  })
}
export function createFormulaRegistry<Permission>(authorize: Authorize<Permission>) {
  const registry = createReadOnlyRegistry<Permission>()
  return {
    lookup: registry.lookup,
    register(calculate: (ket: string, task: AbortSignal) => Promise<string>) {
      registry.register({
        id: 'selection.formula', input: 'selected-molecule-ket', output: ['formula'],
        effect: 'read-only', environment: 'local', execution: 'editor', authorization: 'one-selection-once',
      }, authorize, async (ket, task) => ({ formula: (await calculate(ket, task)).replace(/\s/g, '') }))
    },
    invoke(id: string, permission: Permission, deliver: (result: { readonly formula: string }) => void, timeoutMs?: number) {
      return registry.invoke(id, permission, fields => deliver(Object.freeze({ formula: fields.formula })), timeoutMs)
    },
  }
}
