<?php
/**
 * Crossfire Static theme helpers.
 *
 * The site is a classic WordPress theme whose page bodies live in root-level
 * HTML files. WordPress.com may otherwise resolve those URLs to the front page,
 * so intercept explicit .html requests before template selection or canonical
 * redirects occur.
 */

if (!defined('ABSPATH')) {
    exit;
}

/**
 * Resolve bundled assets against the installed theme directory.
 * This also supports installing an immutable GitHub release archive.
 */
function crossfire_render_static_html($file) {
    $html = file_get_contents($file);
    if ($html === false) {
        status_header(500);
        return;
    }
    echo str_replace(
        '/wp-content/themes/crossfire-static/layout.css',
        esc_url(get_stylesheet_directory_uri() . '/layout.css'),
        $html
    );
}

/**
 * Send existing public WordPress URLs to their matching GitHub pages.
 * Keep the original page records and bypass redirects for previews and POSTs.
 */
function crossfire_redirect_legacy_page($request_path) {
    $method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET';
    if (!in_array($method, array('GET', 'HEAD'), true) || isset($_GET['preview'])) {
        return;
    }
    $routes = array(
        '/about-2' => '/get_to_know_us.html',
        '/about' => '/get_to_know_us.html',
        '/about.html' => '/get_to_know_us.html',
        '/donate' => '/donate.integrated.html',
        '/contact-us' => '/contact.html',
        '/contact' => '/contact.html',
        '/gallery-2' => '/gallery.html',
        '/gallery' => '/gallery.html',
        '/declaration-of-faith' => '/declaration_of_faith.html',
        '/ministries' => '/men_ministry.html',
        '/womens-ministry' => '/women_ministry.html',
        '/youth-ministry-2' => '/youth_ministry.html',
        '/praise-and-worship' => '/praise_and_worship.html',
        '/welcome' => '/index.html',
        '/Members/members.html' => '/members.html',
    );
    $path = rtrim($request_path, '/');
    if (isset($routes[$path])) {
        wp_safe_redirect(home_url($routes[$path]), 301, 'Crossfire Static');
        exit;
    }
}

/**
 * Serve a safe root-level HTML file from this exact theme directory.
 */
function crossfire_serve_static_html_page() {
    $request_uri = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '/';
    $request_path = wp_parse_url($request_uri, PHP_URL_PATH);

    if (!is_string($request_path)) {
        return;
    }

    $decoded_path = rawurldecode($request_path);
    $filename = basename($decoded_path);

    // A deployment check that proves whether the live site is running this build.
    if (isset($_GET['crossfire_route_check'])) {
        status_header(200);
        nocache_headers();
        header('Content-Type: text/plain; charset=UTF-8');
        echo 'crossfire-static-router-v5';
        exit;
    }

    crossfire_redirect_legacy_page($decoded_path);

    // Only allow simple root-level HTML filenames such as gallery.html.
    if (!preg_match('/^(?:[A-Za-z0-9_-]+|donate\.integrated)\.html$/', $filename)) {
        return;
    }

    // Do not reinterpret a nested path as a root file.
    if (trim($decoded_path, '/') !== $filename) {
        return;
    }

    $requested_file = __DIR__ . DIRECTORY_SEPARATOR . $filename;
    if (!is_file($requested_file)) {
        return;
    }

    status_header(200);
    nocache_headers();
    header('Content-Type: text/html; charset=UTF-8');
    header('X-Crossfire-Static-Route: functions-v5');
    crossfire_render_static_html($requested_file);
    exit;
}

// parse_request runs before canonical redirects and normal template selection.
add_action('parse_request', 'crossfire_serve_static_html_page', 0);
// Keep a second interception point for hosting configurations that skip the first.
add_action('template_redirect', 'crossfire_serve_static_html_page', 0);

/**
 * Prevent WordPress from canonicalizing explicit static HTML URLs elsewhere.
 */
function crossfire_disable_html_canonical_redirect($redirect_url, $requested_url) {
    $request_uri = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '';
    $request_path = wp_parse_url($request_uri, PHP_URL_PATH);

    if (is_string($request_path) && preg_match('/\/(?:[A-Za-z0-9_-]+|donate\.integrated)\.html$/', $request_path)) {
        return false;
    }

    return $redirect_url;
}
add_filter('redirect_canonical', 'crossfire_disable_html_canonical_redirect', 10, 2);
