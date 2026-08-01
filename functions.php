<?php
/**
 * Crossfire Static theme helpers.
 *
 * WordPress normally sends unknown paths through the active theme. This hook
 * detects requests for HTML files that are present in this theme and serves
 * the requested file before WordPress can fall back to the homepage.
 */

if (!defined('ABSPATH')) {
    exit;
}

/**
 * Serve a requested static HTML document from the active theme directory.
 */
function crossfire_serve_static_html_page() {
    $request_uri = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '/';
    $request_path = wp_parse_url($request_uri, PHP_URL_PATH);

    if (!is_string($request_path)) {
        return;
    }

    $relative_path = ltrim(rawurldecode($request_path), '/');

    // Only intercept explicit .html page requests.
    if ($relative_path === '' || strtolower(substr($relative_path, -5)) !== '.html') {
        return;
    }

    // Reject traversal and malformed paths.
    if (strpos($relative_path, '..') !== false || strpos($relative_path, "\0") !== false) {
        return;
    }

    $theme_root = realpath(get_stylesheet_directory());
    $requested_file = realpath(get_stylesheet_directory() . DIRECTORY_SEPARATOR . $relative_path);

    if ($theme_root === false || $requested_file === false || !is_file($requested_file)) {
        return;
    }

    $theme_prefix = $theme_root . DIRECTORY_SEPARATOR;
    if (strpos($requested_file, $theme_prefix) !== 0) {
        return;
    }

    status_header(200);
    nocache_headers();
    header('Content-Type: text/html; charset=UTF-8');
    readfile($requested_file);
    exit;
}

// Run before WordPress canonical redirects and normal template selection.
add_action('template_redirect', 'crossfire_serve_static_html_page', 0);
