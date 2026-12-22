import { createContext, useContext } from 'react'
import { useQuery } from '@tanstack/react-query'
import { modelLibrary } from './modelLibrary'

export const libraryKey = ['digital-twin-models']
const defaults = modelLibrary({ categories: [] })
const Library = createContext(defaults)
export const useModelLibrary = () => useContext(Library)

export default function ModelLibraryProvider({ children }) {
  const { data, isError } = useQuery({
    queryKey: libraryKey,
    queryFn: async () => {
      const response = await fetch(`${import.meta.env.BASE_URL}digital-twin/models.json`, { cache: 'no-store' })
      if (!response.ok) throw new Error('Model library unavailable')
      return modelLibrary(await response.json())
    },
    retry: false,
    refetchOnWindowFocus: false,
  })
  const value = data ?? (isError
    ? { ...defaults, warnings: ['Cannot read digital-twin/models.json. Showing built-in symbols.'] }
    : defaults)
  return <Library.Provider value={value}>{children}</Library.Provider>
}
