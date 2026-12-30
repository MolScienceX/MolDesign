import { StandaloneStructServiceProvider } from 'ketcher-standalone'

type Provider = StandaloneStructServiceProvider
type Service = ReturnType<Provider['createStructService']>

export class StructServicePool {
  readonly provider = new StandaloneStructServiceProvider()
  private service?: Service
  private leases = 0
  private queue: Promise<unknown> = Promise.resolve()

  constructor() {
    const create = this.provider.createStructService.bind(this.provider)
    this.provider.createStructService = (options) => this.borrow(() => create(options))
  }

  borrow(create: () => Service): Service {
    if (!this.service) {
      const service = create()
      service.destroy = () => undefined
      this.service = new Proxy(service, {
        get: (target, property) => {
          const value = Reflect.get(target, property) as unknown
          if (typeof value !== 'function' || property === 'addKetcherId' || property === 'destroy') return value
          return (...args: unknown[]) => {
            const result = this.queue.then(() => Reflect.apply(value, target, args) as unknown)
            this.queue = result.then(() => undefined, () => undefined)
            return result
          }
        },
      })
    }
    this.leases += 1
    return this.service
  }

  release(): void {
    this.leases = Math.max(0, this.leases - 1)
  }

  get activeLeases(): number {
    return this.leases
  }
}
