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
        echo 'crossfire-static-router-v4';
        exit;
    }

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
    header('X-Crossfire-Static-Route: functions-v4');
    readfile($requested_file);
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
