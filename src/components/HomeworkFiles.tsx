import React from 'react';
import { Download, FileText, Paperclip } from 'lucide-react';
import type { HomeworkItem } from '../types';

export function HomeworkFiles({ files }: { files?: HomeworkItem['files'] }) {
  return (
    <>
                    {/* Attached files */}
                    {files && files.length > 0 && (
                      <div className="mt-3 space-y-1.5 pt-2 border-t border-slate-800">
                        <p className="flex items-center gap-1 text-[11px] text-slate-400">
                          <Paperclip className="w-3 h-3" /> Файлы ({files.length})
                        </p>
                        {files.map((file, idx) => {
                          const content = <>
                            <FileText className="w-5 h-5 text-blue-400 shrink-0" />
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium break-words">{file.name}</p>
                              <p className="text-[10px] text-slate-400 mt-0.5">
                                {[file.type.toUpperCase(), file.size].filter(Boolean).join(' · ')}
                                {!file.url && ' · Ссылка недоступна'}
                              </p>
                            </div>
                            {file.url && <Download className="w-4 h-4 text-blue-400 shrink-0" />}
                          </>;
                          const className = "flex items-center gap-2 p-3 rounded-xl bg-slate-950/60 border border-slate-800 text-slate-300";
                          return file.url ? (
                            <a key={idx} href={file.url} target="_blank" rel="noopener noreferrer"
                              aria-label={`Открыть файл: ${file.name}`}
                              onClick={e => e.stopPropagation()}
                              className={`${className} hover:bg-slate-800/80 focus-visible:outline-2 focus-visible:outline-blue-400 transition`}>
                              {content}
                            </a>
                          ) : (
                            <div key={idx} onClick={e => e.stopPropagation()} className={className}>{content}</div>
                          );
                        })}
                      </div>
                    )}
    </>
  );
}
