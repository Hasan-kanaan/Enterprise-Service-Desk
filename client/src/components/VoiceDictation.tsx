import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Mic, Square } from 'lucide-react'
import { useFeature } from '@/hooks/useFeature'
import { AdminDisabled } from '@/components/AdminDisabled'

/**
 * Dictation uses the browser's built-in speech recognition (Web Speech API):
 * free, no server call. Chrome, Edge and Safari support it; where it is
 * missing (e.g. Firefox) the button is not shown.
 */
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((event: RecognitionEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
}
type RecognitionEvent = {
  resultIndex: number
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>
}
type RecognitionConstructor = new () => Recognition

function recognitionClass(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor
    webkitSpeechRecognition?: RecognitionConstructor
  }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

const errors: Record<string, string> = {
  'not-allowed':
    'Microphone access was denied. Allow it in your browser settings, or type instead.',
  'service-not-allowed':
    'This browser blocked speech recognition. You can type your description instead.',
  'audio-capture': 'No microphone was found. You can type your description instead.',
  network:
    'Speech recognition needs an internet connection in this browser. You can type instead.',
}

export function VoiceDictation({
  onTranscript,
  disabled = false,
}: {
  onTranscript: (text: string) => void
  disabled?: boolean
}) {
  const enabled = useFeature('aiVoiceDictation')
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const recognition = useRef<Recognition | null>(null)
  const latest = useRef(onTranscript)
  useEffect(() => {
    latest.current = onTranscript
  }, [onTranscript])
  useEffect(() => () => recognition.current?.abort(), [])
  useEffect(() => {
    if (disabled) recognition.current?.stop()
  }, [disabled])
  const Speech = recognitionClass()
  if (!Speech) return null

  const start = () => {
    setError('')
    setInterim('')
    const session = new Speech()
    session.lang = navigator.language || 'en-US'
    session.continuous = true
    session.interimResults = true
    session.onresult = (event) => {
      let pending = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        const text = result[0].transcript.trim()
        if (!text) continue
        if (result.isFinal) latest.current(text)
        else pending += `${pending ? ' ' : ''}${text}`
      }
      setInterim(pending)
    }
    session.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return
      setError(errors[event.error] ?? 'Dictation stopped. You can try again or type instead.')
    }
    session.onend = () => {
      setListening(false)
      setInterim('')
      recognition.current = null
    }
    recognition.current = session
    try {
      session.start()
      setListening(true)
    } catch {
      setError('Could not start dictation. Try again or type instead.')
    }
  }

  return (
    <div className="voice-dictation flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
      <AdminDisabled off={!enabled}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn('h-7 gap-1.5 px-2', listening && 'bg-primary-soft text-primary hover:bg-primary-soft hover:text-primary')}
          aria-pressed={listening}
          disabled={!enabled || (disabled && !listening)}
          onClick={() => (listening ? recognition.current?.stop() : start())}
        >
          {listening ? (
            <>
              <Square className="size-3.5 fill-current" aria-hidden="true" /> Stop
            </>
          ) : (
            <>
              <Mic className="size-3.5" aria-hidden="true" /> Dictate
            </>
          )}
        </Button>
      </AdminDisabled>
      <span role="status" className="text-caption text-muted-foreground">
        {listening ? (interim ? `Hearing: ${interim}` : 'Listening… speak now.') : ''}
      </span>
      {error && (
        <p role="alert" className="m-0 basis-full px-2 text-small text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
