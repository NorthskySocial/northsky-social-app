import {useState} from 'react'

import {useMediaFallbackSession} from './context'
import {type MediaFallbackSession} from './session'

function initialRoute(primary: string, session: MediaFallbackSession) {
  const routes = session.routes(primary)
  return {primary, session, routes, index: 0}
}

export function useMediaFallback(primary: string) {
  const session = useMediaFallbackSession()
  const [selected, setSelected] = useState(() => initialRoute(primary, session))
  let route = selected
  if (route.primary !== primary || route.session !== session) {
    route = initialRoute(primary, session)
    setSelected(route)
  }
  const uri = route.routes[route.index]
  return {
    uri,
    loaded() {
      if (uri !== primary) session.rememberRead(primary)
    },
    /** Moves to the next untried route; false once every route has failed. */
    retry() {
      if (route.index + 1 >= route.routes.length) return false
      route = {...route, index: route.index + 1}
      setSelected(route)
      return true
    },
  }
}
