/**
 * YouTube Music DOM Selectors
 * DOMセレクタを一箇所に集約。YouTube Music側の変更があった場合、ここだけ修正すれば対応可能。
 */
const SELECTORS = {
  // プレイリストのコンテナ
  playlistShelf: 'ytmusic-playlist-shelf-renderer',
  playlistContent: '#contents.ytmusic-playlist-shelf-renderer',

  // プレイリストページ（詳細ページ）
  playlistDetailHeader: 'ytmusic-detail-header-renderer',
  playlistDetailContent: '#contents.ytmusic-section-list-renderer',

  // 曲リスト行
  songRow: 'ytmusic-responsive-list-item-renderer',

  // 行内の各要素
  songTitle: '.title-column yt-formatted-string.title, .title a.yt-simple-endpoint, yt-formatted-string.title',
  songArtist: '.secondary-flex-columns yt-formatted-string a, .secondary-flex-columns yt-formatted-string, .flex-columns .secondary-flex-columns yt-formatted-string',
  songDuration: '.fixed-columns [class*="duration"], .fixed-columns yt-formatted-string:last-child, .duration yt-formatted-string',
  songAlbum: '.secondary-flex-columns .flex-column:nth-child(2) yt-formatted-string a, .secondary-flex-columns .flex-column:nth-child(2) yt-formatted-string',

  // 追加者（共有プレイリスト）
  songAddedBy: '.secondary-flex-columns .flex-column:last-child yt-formatted-string a, .secondary-flex-columns .flex-column:last-child yt-formatted-string',

  // ヘッダーエリア（ツールバー挿入位置）
  headerArea: 'ytmusic-detail-header-renderer, #header.ytmusic-playlist-shelf-renderer',

  // メニューバー（ツールバー挿入位置の代替）
  menuBar: '#top-level-buttons, .menu-bar',

  // プレイリストページかどうかの判定用
  browseEndpoint: 'ytmusic-browse-response',

  // セクションリスト
  sectionListRenderer: 'ytmusic-section-list-renderer',

  // タブバー
  tabBar: 'ytmusic-tab-renderer',
};
