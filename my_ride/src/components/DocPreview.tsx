import React from 'react'

function parseSafeUrl(url?: string | null): URL | null {
  if (!url || typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

function DocPreview({ label, url }: { label: string; url?: string }) {
  const parsedUrl = parseSafeUrl(url)
  const safeUrl = parsedUrl ? parsedUrl.toString() : undefined
  const pathname = parsedUrl ? parsedUrl.pathname.toLowerCase() : ''
  const isPdf = /\.pdf$/i.test(pathname)
  const isImage = !isPdf && /\.(jpg|jpeg|png|webp)$/i.test(pathname)

  return (
    <div className='bg-gray-50 rounded-2xl border overflow-hidden shadow-sm'>
      <div className='px-4 py-2 border-b text-sm font-semibold'>
        {label}
      </div>
      <div className='h-52 flex items-center justify-center bg-white'>
        {!safeUrl && <span className='text-xs text-gray-400'>Image Not Uploaded</span>}

        {isImage && <img src={safeUrl} alt={label} className='w-full h-full object-cover' />}

        {isPdf && <iframe src={safeUrl} title={label} className='w-full h-full' />}
      </div>
      {safeUrl && (
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="block text-center text-xs py-2 font-medium hover:bg-gray-100"
        >
          Open Full Document
        </a>
      )}
    </div>
  )
}

export default DocPreview
