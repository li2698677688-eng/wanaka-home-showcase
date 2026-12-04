// Landing gallery player with the Arcade sidebar playback control.
function createTopGalleryController({ root, slides, onPlaybackBlocked, intervalMs = 4800, transitionMs = 300, loadTimeoutMs = 15_000, preloadDelayMs = 250, reducedMotion: initialReducedMotion = false, lowBandwidth: initialLowBandwidth = false, loopUntilNextReady = false, setTimer = globalThis.setTimeout, clearTimer = globalThis.clearTimeout }) {
    const boundedLoadTimeoutMs = Number.isFinite(loadTimeoutMs) ? Math.min(Math.max(loadTimeoutMs, 1), 30_000) : 15_000;
    const pendingLoads = new Map();
    const failedVideos = new Set();
    const pendingFades = new Map();
    const waitingVideos = new Set();
    const mediaHandlers = new Map();
    const preparedUrls = new WeakMap();
    const retryEconomy = new WeakSet();
    const resettingVideos = new WeakSet();
    const userPausedVideos = new WeakSet();
    let currentIndex = 0;
    let scheduleTimer = null;
    let preloadTimer = null;
    let started = false;
    let paused = false;
    let transitioning = false;
    let reducedMotion = initialReducedMotion;
    let lowBandwidth = initialLowBandwidth;
    let mediaBlocked = false;
    let destroyed = false;
    let mediaEpoch = 0;
    function bufferedStart(video) {
        if (!video || video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
        const floor = lowBandwidth ? 2.2 : 0.25;
        return video.buffered.length > 0 && video.buffered.start(0) <= 0.08 && video.buffered.end(0) >= Math.min(floor, video.duration - 0.05);
    }
    function followingIndex() {
        for(let offset = 1; offset < slides.length; offset++){
            const index = (currentIndex + offset) % slides.length;
            const video = getVideo(index);
            if (video && !failedVideos.has(video)) return index;
        }
        return currentIndex;
    }
    function getVideo(index) {
        return slides[index]?.querySelector('[data-top-gallery-video]') ?? null;
    }
    function canUseMedia() {
        return !destroyed && !reducedMotion && !mediaBlocked;
    }
    function resetVideo(video) {
        if (video.readyState < HTMLMediaElement.HAVE_METADATA) return;
        try {
            video.currentTime = 0;
        } catch  {
            return;
        }
    }
    function revealPoster(index) {
        const picture = slides[index]?.querySelector('[data-top-gallery-poster]');
        if (!picture) return;
        for (const source of picture.querySelectorAll('source[data-srcset]')){
            const srcset = source.getAttribute('data-srcset');
            if (srcset !== null) source.setAttribute('srcset', srcset);
        }
        const image = picture.querySelector('img[data-src]');
        const src = image?.getAttribute('data-src');
        if (image && src !== null && src !== undefined) image.setAttribute('src', src);
    }
    function resetDeferredPoster(index) {
        const picture = slides[index]?.querySelector('[data-top-gallery-poster]');
        if (!picture) return;
        for (const source of picture.querySelectorAll('source[data-srcset]')){
            source.removeAttribute('srcset');
        }
        const image = picture.querySelector('img[data-src]');
        image?.removeAttribute('src');
    }
    function promoteVideoSources(video) {
        const measured = recentMediaMbps();
        let hasSource = false;
        for (const source of video.querySelectorAll('source[data-src]')){
            const nativeRate = Number(source.dataset.nativeMbps);
            const useEconomy = retryEconomy.has(video) || (measured === null ? lowBandwidth || source.media.includes('max-width') && nativeRate > 10 : nativeRate > measured * (measured < 14 ? 0.70 : 1.20));
            const src = (useEconomy ? source.getAttribute('data-low-bandwidth-src') : null) ?? source.getAttribute('data-src');
            if (src === null) continue;
            source.setAttribute('src', src);
            hasSource = true;
        }
        return hasSource;
    }
    function hasPromotedSource(video) {
        return video.querySelector('source[data-src][src]') !== null;
    }
    function unloadVideo(video) {
        const hadMedia = hasPromotedSource(video) || video.classList.contains('is-playing');
        if (hadMedia) video.pause();
        video.classList.remove('is-playing');
        userPausedVideos.delete(video);
        waitingVideos.delete(video);
        if (hadMedia) resetVideo(video);
        let removedSource = false;
        for (const source of video.querySelectorAll('source[data-src][src]')){
            source.removeAttribute('src');
            removedSource = true;
        }
        video.preload = 'none';
        const prepared = preparedUrls.get(video);
        if (prepared) {
            URL.revokeObjectURL(prepared);
            preparedUrls.delete(video);
        }
        if (!removedSource) return;
        resettingVideos.add(video);
        try {
            video.load();
        } catch  {
            video.preload = 'none';
        } finally{
            resettingVideos.delete(video);
        }
    }
    function clearSchedule() {
        if (scheduleTimer === null) return;
        clearTimer(scheduleTimer);
        scheduleTimer = null;
    }
    function clearPreload() {
        if (preloadTimer === null) return;
        clearTimer(preloadTimer);
        preloadTimer = null;
    }
    function clearTimers() {
        clearSchedule();
        clearPreload();
    }
    function settleFade(index) {
        const pending = pendingFades.get(index);
        const slide = slides[index];
        if (pending && slide) {
            slide.removeEventListener('transitionend', pending.handler);
            slide.removeEventListener('transitioncancel', pending.handler);
            clearTimer(pending.timer);
        }
        pendingFades.delete(index);
        const video = getVideo(index);
        if (!video) return;
        video.pause();
        video.classList.remove('is-playing');
        resetVideo(video);
    }
    function clearFades() {
        for (const index of [
            ...pendingFades.keys()
        ])settleFade(index);
    }
    function finishVideoAfterFade(index) {
        const slide = slides[index];
        const video = getVideo(index);
        if (!slide || !video) return;
        if (pendingFades.has(index)) settleFade(index);
        const handler = (event)=>{
            if (event.target !== slide) return;
            const propertyName = event.propertyName;
            if (propertyName && propertyName !== 'opacity') return;
            settleFade(index);
        };
        const timer = setTimer(()=>settleFade(index), transitionMs + 100);
        pendingFades.set(index, {
            handler,
            timer
        });
        slide.addEventListener('transitionend', handler);
        slide.addEventListener('transitioncancel', handler);
    }
    function cancelPendingLoads() {
        for (const pending of [
            ...pendingLoads.values()
        ])pending.cancel();
    }
    function loadVideo(index) {
        if (!canUseMedia()) return Promise.resolve(false);
        const video = getVideo(index);
        if (!video || failedVideos.has(video)) return Promise.resolve(false);
        revealPoster(index);
        const pending = pendingLoads.get(video);
        if (pending) {
            pending.checkBuffer();
            return pending.promise;
        }
        if (hasPromotedSource(video) && bufferedStart(video)) {
            return Promise.resolve(true);
        }
        const needsSource = !hasPromotedSource(video);
        if (needsSource && !promoteVideoSources(video)) {
            failedVideos.add(video);
            return Promise.resolve(false);
        }
        let resolveLoad = ()=>undefined;
        const source = [
            ...video.querySelectorAll('source[src]')
        ].find((s)=>(!s.media || window.matchMedia(s.media).matches) && video.canPlayType(s.type));
        const economy = !!source && source.getAttribute('src') === source.dataset.lowBandwidthSrc;
        const originalMp4 = source?.hasAttribute('data-original-mp4');
        const prepareFile = needsSource && !!source && (originalMp4 ? index !== currentIndex || lowBandwidth : index !== currentIndex && (economy || lowBandwidth && Number(source.dataset.nativeMbps) < 3));
        let request;
        let timeout = null;
        let settled = false;
        const promise = new Promise((resolve)=>{
            resolveLoad = resolve;
        });
        const finish = (loaded, cacheFailure)=>{
            if (settled) return;
            settled = true;
            for (const event of bufferEvents)video.removeEventListener(event, handleLoaded);
            video.removeEventListener('error', handleError);
            if (timeout !== null) clearTimer(timeout);
            const activePending = pendingLoads.get(video);
            if (activePending?.promise === promise) pendingLoads.delete(video);
            request?.abort();
            const retry = cacheFailure && !!source?.dataset.lowBandwidthSrc && !economy && !retryEconomy.has(video);
            if (retry) retryEconomy.add(video);
            else if (cacheFailure) failedVideos.add(video);
            if (!loaded) unloadVideo(video);
            if (retry) void loadVideo(index).then(resolveLoad);
            else resolveLoad(loaded);
        };
        const bufferEvents = [
            'progress',
            'canplay',
            'canplaythrough',
            'loadeddata'
        ];
        const handleLoaded = ()=>{
            if (bufferedStart(video)) finish(true, false);
        };
        const handleError = ()=>finish(false, true);
        const operation = {
            promise,
            checkBuffer: handleLoaded,
            cancel: ()=>finish(false, false)
        };
        pendingLoads.set(video, operation);
        for (const event of bufferEvents)video.addEventListener(event, handleLoaded);
        video.addEventListener('error', handleError);
        timeout = setTimer(()=>{
            const ready = bufferedStart(video);
            finish(ready, !ready);
        }, prepareFile ? originalMp4 ? 120000 : 45000 : boundedLoadTimeoutMs);
        video.preload = 'auto';
        try {
            if (prepareFile && source) {
                request = new AbortController();
                void fetch(source.src, {
                    signal: request.signal,
                    headers: {
                        Range: 'bytes=0-'
                    }
                }).then((response)=>{
                    if (!response.ok) throw new Error(String(response.status));
                    return response.blob();
                }).then((blob)=>{
                    if (settled) return;
                    const url = URL.createObjectURL(blob);
                    preparedUrls.set(video, url);
                    source.src = url;
                    video.load();
                }).catch(()=>{
                    if (!settled) video.load();
                });
            } else if (needsSource) video.load();
        } catch  {
            finish(false, true);
            return promise;
        }
        handleLoaded();
        return promise;
    }
    function activateOnly(index) {
        slides.forEach((slide, slideIndex)=>{
            const active = slideIndex === index;
            slide.classList.toggle('is-active', active);
            slide.inert = !active;
            slide.setAttribute('aria-hidden', String(!active));
        });
        root.dataset.activeSlide = String(index + 1);
    }
    function enterStaticFallback() {
        mediaEpoch += 1;
        clearTimers();
        transitioning = false;
        cancelPendingLoads();
        clearFades();
        for (const slide of slides){
            const video = slide.querySelector('[data-top-gallery-video]');
            if (video) unloadVideo(video);
        }
        currentIndex = 0;
        activateOnly(0);
        revealPoster(0);
        for(let index = 1; index < slides.length; index += 1)resetDeferredPoster(index);
    }
    async function playVideo(index, restart) {
        const video = getVideo(index);
        if (!video || !canUseMedia()) return false;
        const playEpoch = mediaEpoch;
        const loaded = await loadVideo(index);
        if (!loaded || paused || !canUseMedia() || playEpoch !== mediaEpoch) return false;
        if (restart) {
            if (pendingFades.has(index)) settleFade(index);
            resetVideo(video);
        }
        video.muted = true;
        try {
            await video.play();
        } catch  {
            if (!paused && canUseMedia() && playEpoch === mediaEpoch) {
                mediaBlocked = true;
                enterStaticFallback();
                onPlaybackBlocked();
            }
            return false;
        }
        if (paused || !canUseMedia() || playEpoch !== mediaEpoch) {
            video.pause();
            return false;
        }
        video.classList.add('is-playing');
        waitingVideos.delete(video);
        return true;
    }
    function getScheduleDelay(video) {
        if (!video || !video.classList.contains('is-playing') || !Number.isFinite(video.duration) || video.duration <= 0) {
            return intervalMs;
        }
        return Math.max(0, Math.round((video.duration - video.currentTime) * 1000 / video.playbackRate - transitionMs));
    }
    function schedule(replace = false) {
        if (replace) clearSchedule();
        if (scheduleTimer !== null || !started || paused || !canUseMedia() || transitioning || slides.length < 2) {
            return;
        }
        const video = getVideo(currentIndex);
        if (video && !failedVideos.has(video) && !video.classList.contains('is-playing')) return;
        if (video?.paused && video.classList.contains('is-playing')) return;
        if (video && waitingVideos.has(video)) return;
        const scheduledIndex = currentIndex;
        scheduleTimer = setTimer(()=>{
            scheduleTimer = null;
            if (scheduledIndex !== currentIndex || paused || !canUseMedia() || transitioning || video && waitingVideos.has(video)) {
                return;
            }
            if (video?.classList.contains('is-playing') && Number.isFinite(video.duration) && video.duration > 0 && (video.duration - video.currentTime) * 1000 / video.playbackRate > transitionMs + 20) {
                schedule();
                return;
            }
            if (video?.classList.contains('is-playing') && !bufferedStart(getVideo(followingIndex()))) return;
            void showNextSlide();
        }, getScheduleDelay(video));
    }
    function schedulePreload() {
        clearPreload();
        if (!started || paused || !canUseMedia() || slides.length < 2) return;
        if ((loopUntilNextReady || lowBandwidth) && !getVideo(currentIndex)?.classList.contains('is-playing')) return;
        preloadTimer = setTimer(()=>{
            preloadTimer = null;
            const video = getVideo(currentIndex);
            if (video && video.buffered.length && !video.ended && !video.paused && video.buffered.end(video.buffered.length - 1) < video.duration - 0.15 && video.buffered.end(video.buffered.length - 1) - video.currentTime < 4.5 && video.duration - video.currentTime > 1.5) schedulePreload();
            else void preloadNext();
        }, preloadDelayMs);
    }
    async function showNextSlide() {
        if (transitioning || paused || !canUseMedia() || slides.length < 2) return;
        transitioning = true;
        const transitionEpoch = mediaEpoch;
        clearSchedule();
        const previousIndex = currentIndex;
        const previousVideo = getVideo(previousIndex);
        const nextIndex = followingIndex();
        revealPoster(nextIndex);
        const nextVideo = getVideo(nextIndex);
        const loaded = await loadVideo(nextIndex);
        if (transitionEpoch !== mediaEpoch) return;
        if (paused || !canUseMedia() || destroyed) {
            transitioning = false;
            return;
        }
        if (!loaded && (loopUntilNextReady || lowBandwidth)) {
            transitioning = false;
            await playVideo(currentIndex, true);
            schedulePreload();
            return;
        }
        if (loaded && nextVideo) {
            const playing = await playVideo(nextIndex, true);
            if (!playing && mediaBlocked) {
                transitioning = false;
                return;
            }
        }
        if (transitionEpoch !== mediaEpoch) return;
        if (paused || !canUseMedia() || destroyed) {
            transitioning = false;
            return;
        }
        activateOnly(nextIndex);
        currentIndex = nextIndex;
        if (previousIndex !== nextIndex) {
            finishVideoAfterFade(previousIndex);
            if (previousVideo) failedVideos.delete(previousVideo);
        }
        transitioning = false;
        schedule();
        schedulePreload();
    }
    async function resumeCurrent() {
        if (!started || paused || !canUseMedia()) return;
        const video = getVideo(currentIndex);
        if (video && userPausedVideos.has(video)) return;
        await playVideo(currentIndex, false);
        if (paused || !canUseMedia()) return;
        schedule(true);
        schedulePreload();
    }
    async function start() {
        if (destroyed || started || slides.length === 0) return;
        started = true;
        currentIndex = 0;
        activateOnly(0);
        revealPoster(0);
        if (paused || !canUseMedia()) return;
        await playVideo(0, true);
        if (paused || !canUseMedia()) return;
        schedule();
        schedulePreload();
    }
    async function preloadNext() {
        if (paused || !canUseMedia() || slides.length < 2) return;
        const nextIndex = followingIndex();
        revealPoster(nextIndex);
        await loadVideo(nextIndex);
    }
    function pause() {
        if (destroyed) return;
        const video = getVideo(currentIndex);
        if (!paused && video?.controls && video.paused && video.classList.contains('is-playing')) {
            userPausedVideos.add(video);
        }
        mediaEpoch += 1;
        paused = true;
        transitioning = false;
        clearTimers();
        cancelPendingLoads();
        if (started) {
            for (const video of mediaHandlers.keys()){
                if (hasPromotedSource(video) || video.classList.contains('is-playing')) video.pause();
            }
            clearFades();
        }
    }
    function resume() {
        if (destroyed || !paused) return;
        paused = false;
        if (started && canUseMedia()) void resumeCurrent();
    }
    function setPlaybackPolicy(reduced, useLowBandwidth) {
        if (destroyed || reducedMotion === reduced && lowBandwidth === useLowBandwidth) return;
        const wasReduced = reducedMotion;
        const qualityChanged = lowBandwidth !== useLowBandwidth;
        reducedMotion = reduced;
        lowBandwidth = useLowBandwidth;
        if (reducedMotion) {
            if (!wasReduced) enterStaticFallback();
            return;
        }
        if (qualityChanged && !wasReduced) {
            return;
        }
        if (started && !paused && canUseMedia()) void resumeCurrent();
    }
    function refreshSources() {
        if (destroyed) return;
        mediaEpoch += 1;
        clearTimers();
        transitioning = false;
        cancelPendingLoads();
        clearFades();
        failedVideos.clear();
        for (const slide of slides){
            const video = slide.querySelector('[data-top-gallery-video]');
            if (video) unloadVideo(video);
        }
        if (started && !paused && canUseMedia()) void resumeCurrent();
    }
    function handleWaiting(video) {
        waitingVideos.add(video);
        if (video === getVideo(currentIndex)) {
            clearSchedule();
            if (video.currentTime > 0.2 && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) lowBandwidth = true;
        }
    }
    function handlePlaying(video) {
        userPausedVideos.delete(video);
        waitingVideos.delete(video);
        if (video === getVideo(currentIndex)) schedule(true);
    }
    function handleTimeUpdate(video) {
        if (video === getVideo(currentIndex) && !waitingVideos.has(video)) schedule(true);
    }
    function handleEnded(video) {
        if (video !== getVideo(currentIndex) || paused || !canUseMedia()) return;
        clearSchedule();
        if (!bufferedStart(getVideo(followingIndex()))) {
            const endedIndex = currentIndex;
            void playVideo(endedIndex, true);
            void loadVideo(followingIndex()).then((ready)=>{
                if (endedIndex !== currentIndex || paused || !canUseMedia()) return;
                if (ready) void showNextSlide();
                else schedulePreload();
            });
            return;
        }
        void showNextSlide();
    }
    function handleMediaError(video) {
        if (resettingVideos.has(video) || pendingLoads.has(video) || !hasPromotedSource(video)) {
            return;
        }
        failedVideos.add(video);
        unloadVideo(video);
        if (video === getVideo(currentIndex)) schedule(true);
    }
    function addMediaHandler(video, type, handler) {
        const listener = handler;
        video.addEventListener(type, listener);
        const handlers = mediaHandlers.get(video) ?? new Map();
        handlers.set(type, listener);
        mediaHandlers.set(video, handlers);
    }
    for (const slide of slides){
        const video = slide.querySelector('[data-top-gallery-video]');
        if (!video) continue;
        video.defaultPlaybackRate = slide.dataset.scene?.startsWith('dec04-') ? 0.5 : 1;
        video.playbackRate = video.defaultPlaybackRate;
        addMediaHandler(video, 'waiting', ()=>handleWaiting(video));
        addMediaHandler(video, 'stalled', ()=>handleWaiting(video));
        addMediaHandler(video, 'playing', ()=>handlePlaying(video));
        addMediaHandler(video, 'pause', ()=>{
            if (video !== getVideo(currentIndex) || video.ended) return;
            if (video.controls && !paused && canUseMedia() && video.classList.contains('is-playing')) {
                userPausedVideos.add(video);
            }
            clearSchedule();
            if (!transitioning || paused || !canUseMedia() || !video.classList.contains('is-playing')) return;
            mediaEpoch += 1;
            transitioning = false;
            cancelPendingLoads();
        });
        addMediaHandler(video, 'timeupdate', ()=>handleTimeUpdate(video));
        addMediaHandler(video, 'durationchange', ()=>handleTimeUpdate(video));
        addMediaHandler(video, 'ended', ()=>handleEnded(video));
        addMediaHandler(video, 'error', ()=>handleMediaError(video));
    }
    function destroy() {
        if (destroyed) return;
        destroyed = true;
        mediaEpoch += 1;
        clearTimers();
        cancelPendingLoads();
        clearFades();
        for (const [video, handlers] of mediaHandlers){
            for (const [type, handler] of handlers)video.removeEventListener(type, handler);
            unloadVideo(video);
        }
        mediaHandlers.clear();
    }
    return {
        start,
        preloadNext,
        pause,
        resume,
        allowPlayback: () => { mediaBlocked = false; },
        setPlaybackPolicy,
        refreshSources,
        destroy,
        getIndex: ()=>currentIndex
    };
}
function recentMediaMbps() {
    if (typeof performance.getEntriesByType !== 'function') return null;
    const recent = performance.getEntriesByType('resource');
    for(let i = recent.length - 1; i >= 0; i--){
        const entry = recent[i];
        if (!entry.name.includes('/top-gallery/') || !/\.(mp4|webm)$/.test(entry.name) || entry.transferSize <= 0 || entry.encodedBodySize < 262144 || performance.now() - entry.responseEnd > 60000) continue;
        const ms = entry.responseEnd - entry.responseStart;
        if (ms > 0) return entry.encodedBodySize * 8 / ms / 1000;
    }
    return null;
}
function initialPosterMbps(root) {
    const poster = root.querySelector('[data-top-gallery-poster] img');
    const url = poster?.currentSrc || poster?.src;
    if (!url || typeof performance.getEntriesByName !== 'function') return null;
    for (const entry of performance.getEntriesByName(url, 'resource').reverse()){
        const timing = entry;
        const transferMs = timing.responseEnd - timing.responseStart || timing.duration;
        if (timing.transferSize > 0 && timing.encodedBodySize >= 16_384 && transferMs > 0 && performance.now() - timing.responseEnd < 5000) {
            return timing.encodedBodySize * 8 / transferMs / 1000;
        }
    }
    return null;
}
function networkQuality(connection, root) {
    const type = connection?.effectiveType;
    const downlink = connection?.downlink ?? 0;
    if (connection?.saveData || type && /(^|-)2g$/i.test(type) || downlink > 0 && downlink <= 0.6) {
        return 'poster';
    }
    const measured = initialPosterMbps(root);
    const weakHint = downlink > 0 && downlink < 8;
    if (type === '3g' || measured !== null && (measured < 2 || (weakHint || !connection) && measured < 5)) return 'lite';
    return 'full';
}
function listenToMediaQuery(query, listener) {
    if (typeof query.addEventListener === 'function') {
        query.addEventListener('change', listener);
        return ()=>query.removeEventListener('change', listener);
    }
    const legacyQuery = query;
    legacyQuery.addListener?.(listener);
    return ()=>legacyQuery.removeListener?.(listener);
}
function initTopGallery(root = document.querySelector('[data-top-gallery]'), options = {}) {
    const slides = root ? [
        ...root.querySelectorAll('[data-top-gallery-slide]')
    ] : [];
    if (!root || slides.length === 0) return ()=>undefined;
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mobileQuery = window.matchMedia('(max-width: 820px) and (orientation: portrait)');
    const connectedNavigator = navigator;
    const connection = connectedNavigator.connection ?? connectedNavigator.mozConnection ?? connectedNavigator.webkitConnection;
    const quality = networkQuality(connection, root);
    const button = document.querySelector('.video-control');
    let userPreference = null;
    const wantsPlayback = ()=>userPreference ?? (!reducedMotionQuery.matches && networkQuality(connection, root) !== 'poster');
    const updateButton = ()=>{
        button.textContent = wantsPlayback() ? 'Pause animation' : 'Play animation';
    };
    updateButton();
    const controller = createTopGalleryController({
        ...options,
        onPlaybackBlocked() {
            userPreference = false;
            updateButton();
            controller.pause();
        },
        transitionMs: 0,
        root,
        slides,
        reducedMotion: reducedMotionQuery.matches || quality === 'poster',
        lowBandwidth: quality === 'lite'
    });
    let cleanedUp = false;
    let inViewport = !document.hidden && !location.hash && window.scrollY === 0;
    let viewportObserver = null;
    controller.pause();
    const initialPoster = slides[0]?.querySelector('[data-top-gallery-poster] img');
    const provisional = connection?.effectiveType === '4g' && (connection.downlink ?? 10) < 8;
    let waitingForSample = (provisional || !connection) && !initialPoster?.complete;
    let sampleTimeout;
    const maybeStart = ()=>{
        if (!wantsPlayback() || !inViewport || document.hidden || cleanedUp || waitingForSample) return;
        const startPromise = controller.start();
        void startPromise.then(()=>{
            if (wantsPlayback() && !document.hidden && inViewport && !cleanedUp) controller.resume();
        });
    };
    const syncViewport = ()=>{
        if (!wantsPlayback() || document.hidden || !inViewport) controller.pause();
        else maybeStart();
    };
    const handleVisibilityChange = ()=>syncViewport();
    const handlePolicyChange = ()=>{
        const currentQuality = networkQuality(connection, root);
        controller.setPlaybackPolicy(userPreference !== true && (reducedMotionQuery.matches || currentQuality === 'poster'), currentQuality === 'lite');
    };
    const togglePlayback = ()=>{
        userPreference = !wantsPlayback();
        if (userPreference) controller.allowPlayback();
        handlePolicyChange();
        updateButton();
        syncViewport();
    };
    const preferencesChanged = ()=>{
        if (userPreference === true && (reducedMotionQuery.matches || networkQuality(connection, root) === 'poster')) userPreference = null;
        handlePolicyChange();
        updateButton();
        syncViewport();
    };
    button.addEventListener('click', togglePlayback);
    const handleBreakpointChange = ()=>controller.refreshSources();
    const handleOnline = ()=>controller.refreshSources();
    const removeReducedMotionListener = listenToMediaQuery(reducedMotionQuery, preferencesChanged);
    const removeBreakpointListener = listenToMediaQuery(mobileQuery, handleBreakpointChange);
    const posterReady = ()=>{
        clearTimeout(sampleTimeout);
        const deferred = waitingForSample;
        waitingForSample = false;
        handlePolicyChange();
        if (deferred) syncViewport();
    };
    initialPoster?.addEventListener('load', posterReady);
    initialPoster?.addEventListener('error', posterReady);
    if (waitingForSample) sampleTimeout = setTimeout(posterReady, 1200);
    connection?.addEventListener?.('change', preferencesChanged);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    let removeFallbackViewportListeners = ()=>undefined;
    if (inViewport) syncViewport();
    if (typeof IntersectionObserver === 'function') {
        viewportObserver = new IntersectionObserver((entries)=>{
            inViewport = entries.some((entry)=>entry.isIntersecting);
            syncViewport();
        }, {
            threshold: 0.01
        });
        viewportObserver.observe(root);
    } else {
        const updateViewport = ()=>{
            const bounds = root.getBoundingClientRect();
            const viewportHeight = window.innerHeight;
            inViewport = bounds.bottom > 0 && bounds.top < viewportHeight;
            syncViewport();
        };
        window.addEventListener('scroll', updateViewport, {
            passive: true
        });
        window.addEventListener('resize', updateViewport);
        removeFallbackViewportListeners = ()=>{
            window.removeEventListener('scroll', updateViewport);
            window.removeEventListener('resize', updateViewport);
        };
        updateViewport();
    }
    let cleanup = ()=>undefined;
    const handlePageHide = (event)=>{
        if (event.persisted) controller.pause();
        else cleanup();
    };
    const handlePageShow = (event)=>{
        if (!event.persisted || cleanedUp) return;
        syncViewport();
    };
    cleanup = ()=>{
        if (cleanedUp) return;
        cleanedUp = true;
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('pageshow', handlePageShow);
        window.removeEventListener('online', handleOnline);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        button.removeEventListener('click', togglePlayback);
        removeReducedMotionListener();
        removeBreakpointListener();
        clearTimeout(sampleTimeout);
        initialPoster?.removeEventListener('load', posterReady);
        initialPoster?.removeEventListener('error', posterReady);
        connection?.removeEventListener?.('change', preferencesChanged);
        viewportObserver?.disconnect();
        removeFallbackViewportListeners();
        controller.destroy();
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return cleanup;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./hero-media-sw.js').catch(()=>{});
initTopGallery(undefined, {
    loopUntilNextReady: true
});
