<?php
function helper_fmt($s)
{
    return strtoupper($s);
}

function helper_log($s)
{
    return helper_fmt($s) . "\n";
}
