/**
 * YTMusic Enhancer - Content Script
 * YouTube Musicのプレイリストにソート・検索・UIエンハンスメント機能を追加
 * (v1.2: ユーザーソート修正、デバッグログ追加)
 */

(function () {
    'use strict';

    // ============================
    // 状態管理
    // ============================
    let originalOrder = [];
    let currentSort = { key: 'default', direction: 'asc' };
    let toolbarInjected = false;
    let currentUrl = location.href;

    // ============================
    // ユーティリティ
    // ============================

    function parseDuration(durationStr) {
        if (!durationStr) return 0;
        const clean = durationStr.trim();
        const parts = clean.split(':').map(Number);
        if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
        if (parts.length === 2) return parts[0] * 60 + parts[1];
        return parts[0] || 0;
    }

    function waitForElement(selector, timeout = 8000) {
        return new Promise((resolve, reject) => {
            const el = document.querySelector(selector);
            if (el) return resolve(el);

            const observer = new MutationObserver((_, obs) => {
                const el = document.querySelector(selector);
                if (el) {
                    obs.disconnect();
                    resolve(el);
                }
            });

            observer.observe(document.body, { childList: true, subtree: true });

            setTimeout(() => {
                observer.disconnect();
                reject(new Error(`Timeout waiting for ${selector}`));
            }, timeout);
        });
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // ============================
    // プレイリストアイテム解析
    // ============================

    function getSongRows() {
        return Array.from(document.querySelectorAll(SELECTORS.songRow));
    }

    function extractSongData(row, index) {
        // タイトル
        const titleEl = row.querySelector(SELECTORS.songTitle);
        const title = titleEl ? titleEl.textContent.trim() : '';

        // フレックスカラム（アーティスト、アルバム、追加者などが含まれる）
        const flexColumns = Array.from(row.querySelectorAll('.secondary-flex-columns .flex-column, .secondary-flex-columns yt-formatted-string:not([hidden])'));

        let artist = '';
        let album = '';
        let addedBy = '';

        // デバッグ用: 最初の数行だけカラム内容をログ出力（ユーザー報告の不具合調査用）
        if (index < 3) {
            console.log(`[YTMusic Enhancer] Row ${index} Flex Columns:`, flexColumns.map(c => c.textContent.trim()));
        }

        if (flexColumns.length > 0) {
            // 1. アーティスト（通常1列目）
            const firstCol = flexColumns[0];
            const artistLink = firstCol.querySelector('a');
            artist = artistLink ? artistLink.textContent.trim() : firstCol.textContent.trim();

            // "Artist • Album" の結合ケース
            if (!artist && firstCol.textContent.includes(' • ')) {
                const parts = firstCol.textContent.split(' • ');
                artist = parts[0];
                album = parts[1] || '';
            }
        }

        if (flexColumns.length >= 2) {
            // 2列目以降の処理を少し柔軟に
            // 通常: Artist, Album, AddedBy
            // または: Artist, Album
            // または: Artist, AddedBy

            // ヒューリスティック: 
            // 最後の列が「追加者」である可能性が高い（Durationを除く）
            // しかし、Albumが最後の場合もある

            // 戦略: 
            // もし列が3つ以上なら、最後はAddedByとみなす
            // もし列が2つなら、2列目はAlbumかAddedBy。
            // AddedByリンクは通常 `channel/UC...` を含む。Albumは `browse/MPRE...`。

            const lastCol = flexColumns[flexColumns.length - 1];
            const lastLinks = Array.from(lastCol.querySelectorAll('a'));
            const lastLinkHref = lastLinks.length > 0 ? lastLinks[0].getAttribute('href') : '';

            const isAlbum = lastLinkHref && lastLinkHref.includes('browse/MPRE');
            const isUser = lastLinkHref && lastLinkHref.includes('channel/UC');

            if (flexColumns.length >= 3) {
                // 3列以上あるなら、最後はAddedBy、その前はAlbumと仮定
                addedBy = lastCol.textContent.trim();
                album = flexColumns[flexColumns.length - 2].textContent.trim();
            } else {
                // 2列の場合
                if (isUser && !isAlbum) {
                    // ユーザーリンクっぽければAddedBy
                    addedBy = lastCol.textContent.trim();
                } else {
                    // そうでなければAlbumとみなすが、一応AddedByソートの対象にもする（フォールバック）
                    album = lastCol.textContent.trim();
                    // ※ここが重要: 共有プレイリストでAlbum列がなくAddedBy列だけの場合がある
                    // ユーザーが「追加者順」を押したときは、この列を使ってソートさせる
                    addedBy = lastCol.textContent.trim();
                }
            }
        }

        // Duration
        let duration = '';
        const fixedCols = row.querySelectorAll('.fixed-columns yt-formatted-string');
        if (fixedCols.length > 0) {
            const lastFixed = fixedCols[fixedCols.length - 1];
            const text = lastFixed.textContent.trim();
            if (/^\d+:\d+/.test(text)) {
                duration = text;
            }
        }
        if (!duration) {
            const durationEl = row.querySelector('[class*="duration"], .duration');
            if (durationEl) duration = durationEl.textContent.trim();
        }

        return {
            element: row,
            index,
            title,
            artist,
            album,
            duration,
            durationSeconds: parseDuration(duration),
            addedBy
        };
    }

    // ============================
    // 統計ロジック
    // ============================

    function calculateStats() {
        const rows = getSongRows();
        const stats = {};

        rows.forEach((row, i) => {
            const data = extractSongData(row, i);
            const artist = data.artist || 'Unknown Artist';

            if (!stats[artist]) {
                stats[artist] = 0;
            }
            stats[artist]++;
        });

        return Object.entries(stats)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count);
    }

    function showStatsModal() {
        const stats = calculateStats();
        const totalSongs = getSongRows().length;

        const existing = document.querySelector('.ytme-modal-overlay');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.className = 'ytme-modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'ytme-modal';

        const header = document.createElement('div');
        header.className = 'ytme-modal-header';
        header.innerHTML = `
      <h3 class="ytme-modal-title">アーティスト統計 (全${totalSongs}曲)</h3>
      <button class="ytme-modal-close">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
      </button>
    `;

        const content = document.createElement('div');
        content.className = 'ytme-modal-content';

        stats.forEach((item, index) => {
            const row = document.createElement('div');
            row.className = 'ytme-stat-row';
            row.innerHTML = `
        <div class="ytme-stat-rank">#${index + 1}</div>
        <div class="ytme-stat-name" title="${item.name}">${item.name}</div>
        <div class="ytme-stat-count">${item.count}曲</div>
      `;
            content.appendChild(row);
        });

        modal.appendChild(header);
        modal.appendChild(content);
        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        const closeBtn = header.querySelector('.ytme-modal-close');
        const close = () => {
            overlay.classList.remove('visible');
            setTimeout(() => overlay.remove(), 250);
        };

        closeBtn.addEventListener('click', close);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) close();
        });

        requestAnimationFrame(() => {
            overlay.classList.add('visible');
        });
    }

    // ============================
    // ソートロジック
    // ============================

    function sortSongs(key, direction) {
        const rows = getSongRows();
        if (rows.length === 0) return;

        if (originalOrder.length === 0 || originalOrder.length !== rows.length) {
            originalOrder = rows.map((row, i) => ({ element: row, index: i }));
        }

        const songsData = rows.map((row, i) => extractSongData(row, i));

        let sorted;
        if (key === 'default') {
            sorted = [...originalOrder];
        } else {
            sorted = [...songsData].sort((a, b) => {
                let valA, valB;

                switch (key) {
                    case 'title':
                        valA = a.title.toLowerCase();
                        valB = b.title.toLowerCase();
                        break;
                    case 'artist':
                        valA = a.artist.toLowerCase();
                        valB = b.artist.toLowerCase();
                        break;
                    case 'duration':
                        valA = a.durationSeconds;
                        valB = b.durationSeconds;
                        return direction === 'asc' ? valA - valB : valB - valA;
                    case 'addedBy':
                        // albumプロパティもフォールバックとして使用する可能性
                        valA = (a.addedBy || a.album || '').toLowerCase();
                        valB = (b.addedBy || b.album || '').toLowerCase();
                        break;
                    case 'album':
                        valA = a.album.toLowerCase();
                        valB = b.album.toLowerCase();
                        break;
                    default:
                        return 0;
                }

                if (valA < valB) return direction === 'asc' ? -1 : 1;
                if (valA > valB) return direction === 'asc' ? 1 : -1;
                return 0;
            });
        }

        const container = rows[0].parentElement;
        if (!container) return;

        sorted.forEach(item => {
            container.appendChild(item.element);
        });

        updateActiveButton(key);
        currentSort = { key, direction };
    }

    // ============================
    // フィルター機能 (変更なし)
    // ============================

    function filterSongs(query) {
        const rows = getSongRows();
        const lowerQuery = query.toLowerCase().trim();

        rows.forEach(row => {
            if (!lowerQuery) {
                row.style.display = '';
                return;
            }

            const data = extractSongData(row, 0);
            const searchText = `${data.title} ${data.artist} ${data.album} ${data.addedBy}`.toLowerCase();

            if (searchText.includes(lowerQuery)) {
                row.style.display = '';
            } else {
                row.style.display = 'none';
            }
        });

        updateFilterCount(rows, lowerQuery);
    }

    function updateFilterCount(rows, query) {
        const countEl = document.getElementById('ytme-filter-count');
        if (!countEl) return;

        if (!query) {
            countEl.textContent = '';
            countEl.style.display = 'none';
            return;
        }

        const visible = rows.filter(r => r.style.display !== 'none').length;
        countEl.textContent = `${visible}/${rows.length} 曲`;
        countEl.style.display = 'inline-block';
    }

    // ============================
    // UI ツールバー
    // ============================

    function updateActiveButton(activeKey) {
        document.querySelectorAll('.ytme-sort-btn').forEach(btn => {
            btn.classList.toggle('ytme-active', btn.dataset.sortKey === activeKey);
        });
    }

    function createToolbar() {
        if (document.getElementById('ytme-toolbar')) return;

        const toolbar = document.createElement('div');
        toolbar.id = 'ytme-toolbar';
        toolbar.innerHTML = `
      <div class="ytme-toolbar-inner">
        <div class="ytme-toolbar-section">
          <span class="ytme-label">ソート</span>
          <div class="ytme-btn-group">
            <button class="ytme-sort-btn ytme-active" data-sort-key="default" title="デフォルト順">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z"/></svg>
            </button>
            <button class="ytme-sort-btn" data-sort-key="title" title="曲名順">曲名</button>
            <button class="ytme-sort-btn" data-sort-key="artist" title="アーティスト順">歌手</button>
            <button class="ytme-sort-btn" data-sort-key="album" title="アルバム順">アルバム</button>
            <button class="ytme-sort-btn" data-sort-key="duration" title="曲の長さ順">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg>
            </button>
            <button class="ytme-sort-btn" data-sort-key="addedBy" title="追加者順（共有プレイリスト用）">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>
            </button>
          </div>
          <button class="ytme-direction-btn" id="ytme-direction-toggle" title="昇順/降順切り替え">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" id="ytme-direction-icon">
              <path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>
            </svg>
          </button>
        </div>

        <div class="ytme-toolbar-section">
           <button class="ytme-sort-btn" id="ytme-stats-btn" title="アーティスト統計を表示" style="color:var(--ytme-accent);">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" style="margin-right:4px;">
                <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM9 17H7v-7h2v7zm4 0h-2V7h2v10zm4 0h-2v-4h2v4z"/>
              </svg>
              統計
            </button>
        </div>
        
        <div class="ytme-toolbar-section" style="flex: 1 1 auto;">
           <div class="ytme-search-wrapper">
             <input type="text" id="ytme-search-input" placeholder="検索..." autocomplete="off" />
             <span id="ytme-filter-count"></span>
             <button id="ytme-search-clear" class="ytme-clear-btn" title="クリア" style="display:none;">
               <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                 <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
               </svg>
             </button>
           </div>
        </div>

        <button class="ytme-collapse-btn" id="ytme-collapse-toggle" title="折りたたみ">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
            <path d="M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z"/>
          </svg>
        </button>
      </div>
    `;
        return toolbar;
    }

    function injectToolbar() {
        if (document.getElementById('ytme-toolbar')) return;

        const toolbar = createToolbar();
        const targets = [
            () => {
                const header = document.querySelector('ytmusic-detail-header-renderer');
                if (header) {
                    header.parentElement.insertBefore(toolbar, header.nextSibling);
                    return true;
                }
                return false;
            },
            () => {
                const immHeader = document.querySelector('ytmusic-immersive-header-renderer');
                if (immHeader) {
                    immHeader.parentElement.insertBefore(toolbar, immHeader.nextSibling);
                    return true;
                }
                return false;
            },
            () => {
                const shelf = document.querySelector(SELECTORS.playlistShelf);
                if (shelf) {
                    shelf.parentElement.insertBefore(toolbar, shelf);
                    return true;
                }
                return false;
            }
        ];

        for (const tryInsert of targets) {
            if (tryInsert()) {
                setupToolbarEvents(toolbar);
                toolbarInjected = true;
                return;
            }
        }
    }

    function setupToolbarEvents(toolbar) {
        toolbar.querySelectorAll('.ytme-sort-btn').forEach(btn => {
            if (btn.id === 'ytme-stats-btn') return;
            btn.addEventListener('click', () => {
                const key = btn.dataset.sortKey;
                if (currentSort.key === key && key !== 'default') {
                    currentSort.direction = currentSort.direction === 'asc' ? 'desc' : 'asc';
                } else {
                    currentSort.direction = 'asc';
                }
                sortSongs(key, currentSort.direction);
                updateDirectionIcon();
            });
        });

        const statsBtn = toolbar.querySelector('#ytme-stats-btn');
        if (statsBtn) statsBtn.addEventListener('click', showStatsModal);

        const dirToggle = toolbar.querySelector('#ytme-direction-toggle');
        if (dirToggle) {
            dirToggle.addEventListener('click', () => {
                currentSort.direction = currentSort.direction === 'asc' ? 'desc' : 'asc';
                if (currentSort.key !== 'default') {
                    sortSongs(currentSort.key, currentSort.direction);
                }
                updateDirectionIcon();
            });
        }

        const searchInput = toolbar.querySelector('#ytme-search-input');
        const clearBtn = toolbar.querySelector('#ytme-search-clear');
        let searchTimeout;

        if (searchInput) {
            searchInput.addEventListener('input', () => {
                clearTimeout(searchTimeout);
                searchTimeout = setTimeout(() => {
                    filterSongs(searchInput.value);
                    clearBtn.style.display = searchInput.value ? 'flex' : 'none';
                }, 200);
            });
            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    searchInput.value = '';
                    filterSongs('');
                    clearBtn.style.display = 'none';
                    searchInput.blur();
                }
                e.stopPropagation();
            });
        }

        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                searchInput.value = '';
                filterSongs('');
                clearBtn.style.display = 'none';
            });
        }

        const collapseToggle = toolbar.querySelector('#ytme-collapse-toggle');
        if (collapseToggle) {
            collapseToggle.addEventListener('click', () => {
                toolbar.classList.toggle('ytme-collapsed');
            });
        }
    }

    function updateDirectionIcon() {
        const icon = document.getElementById('ytme-direction-icon');
        if (icon) {
            icon.style.transform = currentSort.direction === 'desc' ? 'rotate(180deg)' : 'rotate(0deg)';
        }
    }

    function isPlaylistPage() {
        return location.href.includes('/playlist') || location.href.includes('list=');
    }

    function removeToolbar() {
        const existing = document.getElementById('ytme-toolbar');
        if (existing) existing.remove();
        toolbarInjected = false;
        originalOrder = [];
        currentSort = { key: 'default', direction: 'asc' };
    }

    async function onPageChange() {
        const newUrl = location.href;
        if (newUrl === currentUrl && toolbarInjected) return;
        currentUrl = newUrl;

        removeToolbar();

        if (!isPlaylistPage()) return;

        await sleep(1500);

        try {
            await waitForElement(SELECTORS.songRow, 10000);
        } catch (e) {
            console.log('[YTMusic Enhancer] プレイリストの曲が見つかりません');
            return;
        }

        await sleep(500);
        injectToolbar();
    }

    function setupKeyboardShortcuts() {
        document.addEventListener('keydown', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return;
            if (e.ctrlKey && e.shiftKey && e.key === 'F') {
                e.preventDefault();
                const searchInput = document.getElementById('ytme-search-input');
                if (searchInput) {
                    searchInput.focus();
                    searchInput.select();
                }
            }
        });
    }

    function init() {
        const observer = new MutationObserver(() => {
            if (location.href !== currentUrl) {
                onPageChange();
            }
        });

        observer.observe(document.body, { childList: true, subtree: true });

        onPageChange();

        document.addEventListener('yt-navigate-finish', () => setTimeout(onPageChange, 500));
        window.addEventListener('popstate', () => setTimeout(onPageChange, 500));
        setupKeyboardShortcuts();

        console.log('[YTMusic Enhancer] v1.2 initialized');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
