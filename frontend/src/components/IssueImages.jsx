import React from 'react';

export default function IssueImages({ photos = [], repairEvidence = [] }) {
  const imageGroups = [
    { label: 'Reported photos', images: photos },
    { label: 'Repair evidence', images: repairEvidence },
  ].filter((group) => group.images.some((image) => image?.url));

  if (!imageGroups.length) return null;

  return (
    <div className="mt-3 space-y-3">
      {imageGroups.map((group) => (
        <div key={group.label}>
          <p className="mb-2 text-xs font-medium text-slate-600">{group.label}</p>
          <div className="flex flex-wrap gap-2">
            {group.images.filter((image) => image?.url).map((image, index) => (
              <a
                key={`${image.url}-${index}`}
                href={image.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${group.label.toLowerCase()} image ${index + 1}`}
              >
                <img
                  src={image.url}
                  alt={`${group.label} ${index + 1}`}
                  loading="lazy"
                  className="h-24 w-24 rounded-lg border border-slate-200 object-cover"
                />
              </a>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
