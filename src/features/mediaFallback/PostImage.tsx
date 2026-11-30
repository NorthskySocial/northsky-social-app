import {Image, type ImageProps} from 'expo-image'

import {useMediaFallback} from './useMediaFallback'

export function PostImage({
  uri,
  onLoadUri,
  ...props
}: Omit<ImageProps, 'source'> & {
  uri: string
  /** Reports the URI that actually loaded, which may be an alternate. */
  onLoadUri?: (uri: string) => void
}) {
  const media = useMediaFallback(uri)
  return (
    <Image
      {...props}
      source={{uri: media.uri}}
      onLoad={e => {
        media.loaded()
        onLoadUri?.(media.uri)
        props.onLoad?.(e)
      }}
      onError={e => {
        if (!media.retry()) props.onError?.(e)
      }}
    />
  )
}
