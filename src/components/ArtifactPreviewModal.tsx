import { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';

interface ArtifactPreviewModalProps {
  artifactPath: string | null;
  onClose: () => void;
}

interface LoadedArtifact {
  path: string;
  sizeBytes: number;
  updatedAt: string;
  content: string;
}

export function ArtifactPreviewModal({ artifactPath, onClose }: ArtifactPreviewModalProps) {
  const [data, setData] = useState<LoadedArtifact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!artifactPath) return;
    let active = true;
    setLoading(true);
    setError(null);
    setData(null);

    fetch(`/api/artifacts/read?path=${encodeURIComponent(artifactPath)}`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || 'Não foi possível ler o artefato.');
        if (active) setData(body as LoadedArtifact);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Erro ao ler arquivo.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [artifactPath]);

  if (!artifactPath) return null;

  const copyContent = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Inspecionar artefato ${artifactPath}`}
    >
      <div className="bg-[#0F1629] border border-blue-400/25 rounded-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-blue-400/15 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-mono text-sm font-semibold text-white truncate">
              workspace/{artifactPath}
            </h2>
            {data && (
              <p className="mt-0.5 text-xs text-slate-400 font-mono tabular-nums">
                {data.sizeBytes} bytes · atualizado às{' '}
                {new Date(data.updatedAt).toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {data && (
              <button
                type="button"
                onClick={() => void copyContent()}
                className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141D35] border border-blue-400/20 hover:bg-[#1B2747] rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Copiar conteúdo
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar pré-visualização"
              className="p-1.5 text-slate-400 hover:text-white rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-[#070A13] p-5">
          {loading ? (
            <p className="font-mono text-xs text-slate-400">Lendo arquivo em disco...</p>
          ) : error ? (
            <p className="font-mono text-xs text-rose-400">{error}</p>
          ) : (
            <pre className="font-mono text-xs leading-relaxed text-slate-100 whitespace-pre-wrap">
              {data?.content}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
