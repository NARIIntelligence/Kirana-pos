import { PlayCircle } from 'lucide-react';
import { getYouTubeEmbedUrl } from '../utils/subscription';

interface YouTubeEmbedCardProps {
  url?: string;
  title?: string;
  description?: string;
  compact?: boolean;
}

export function YouTubeEmbedCard({
  url,
  title = 'Training Video',
  description,
  compact = false,
}: YouTubeEmbedCardProps) {
  const embedUrl = getYouTubeEmbedUrl(url);
  if (!embedUrl) return null;

  return (
    <div
      className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${
        compact ? '' : 'p-4 sm:p-6'
      }`}
    >
      {(title || description) && (
        <div className={compact ? 'border-b border-slate-100 px-4 py-3' : 'mb-4'}>
          <div className="flex items-center gap-2 text-slate-900">
            <PlayCircle className="h-5 w-5 shrink-0 text-indigo-600" />
            <h3 className={compact ? 'text-sm font-bold' : 'text-lg font-bold'}>{title}</h3>
          </div>
          {description && (
            <p className="mt-1 text-sm text-slate-600">{description}</p>
          )}
        </div>
      )}
      <div className="aspect-video w-full overflow-hidden rounded-xl bg-slate-950">
        <iframe
          src={embedUrl}
          title={title}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="h-full w-full border-0"
        />
      </div>
    </div>
  );
}
