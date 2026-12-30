import { takeView, viewRoot } from './pluginView'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { net, protocol } from 'electron'
import { APP_PROTOCOL_HOST, APP_PROTOCOL_SCHEME } from '../../../shared/branding'

export function registerAppScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_PROTOCOL_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
  ])
}

export function resolveRendererPath(rendererDistDir: string, requestUrl: string) {
  const root = path.resolve(rendererDistDir)
  let pathname: string

  try {
    pathname = decodeURIComponent(new URL(requestUrl).pathname)
  } catch {
    return null
  }

  if (pathname.includes('\0')) {
    return null
  }

  const filePath = path.resolve(root, pathname.replace(/^[/\\]+/, ''))
  const relativePath = path.relative(root, filePath)

  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    return null
  }

  return filePath
}

export function handleAppProtocol(rendererDistDir: string) {
  protocol.handle(APP_PROTOCOL_SCHEME, (request) => {
    const url = new URL(request.url)
    if (url.pathname.startsWith(viewRoot)) {
      if (url.host !== APP_PROTOCOL_HOST || request.method !== 'GET') return new Response(null, { status: 403 })
      return takeView(url.pathname) ?? new Response(null, { status: 404 })
    }
    const filePath = resolveRendererPath(rendererDistDir, request.url)

    if (!filePath) {
      return new Response('Forbidden', { status: 403 })
    }

    return net.fetch(pathToFileURL(filePath).toString())
  })
}
