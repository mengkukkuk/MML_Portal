import { useQuery } from '@tanstack/react-query'
import { fetchImageFolders } from '@/api/digitalTwin'

/** Folder names under the image root, for the editor's picker (admin only). */
export default function useImageFolders({ enabled = true } = {}) {
  const query = useQuery({
    queryKey: ['twin-image-folders'],
    queryFn: fetchImageFolders,
    enabled,
    staleTime: 30_000,
    retry: false,
  })
  return { folders: query.data ?? [], status: query.isError ? 'error' : query.isPending ? 'loading' : 'ready' }
}
