/* global document, window */
/* Matomo */
(function () {
  const queue = window._paq = window._paq || []
  const tracker = 'https://tongji.mmoke.com/'
  queue.push(['setTrackerUrl', tracker + 'matomo.php'])
  queue.push(['setSiteId', '14'])
  queue.push(['trackPageView'])
  queue.push(['enableLinkTracking'])

  const script = document.createElement('script')
  script.async = true
  script.src = tracker + 'matomo.js'
  document.head.appendChild(script)
})()
