<?php
/**
 * Main fallback template for the Crossfire Static theme.
 *
 * Explicit .html requests are handled early by functions.php. WordPress uses
 * this template only when no static HTML page was requested or found.
 */

if (!defined('ABSPATH')) {
    exit;
}

header('Content-Type: text/html; charset=UTF-8');
readfile(get_stylesheet_directory() . DIRECTORY_SEPARATOR . 'index.html');
