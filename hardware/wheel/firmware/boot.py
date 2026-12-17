# Runs before USB starts: the Pico presents itself as one game controller.
import usb_hid
import supervisor

supervisor.set_usb_identification("APEX GP", "APEX GP Wheel")  # the game recognises this name

DESCRIPTOR = bytes((
    0x05, 0x01,        # Usage Page (Generic Desktop)
    0x09, 0x05,        # Usage (Gamepad)
    0xA1, 0x01,        # Collection (Application)
    0x85, 0x04,        #   Report ID (4)
    0x05, 0x09,        #   Usage Page (Button)
    0x19, 0x01,        #   Usage Minimum (1)
    0x29, 0x18,        #   Usage Maximum (24)
    0x15, 0x00,        #   Logical Minimum (0)
    0x25, 0x01,        #   Logical Maximum (1)
    0x75, 0x01,        #   Report Size (1)
    0x95, 0x18,        #   Report Count (24)
    0x81, 0x02,        #   Input (Data, Variable, Absolute)
    0x05, 0x01,        #   Usage Page (Generic Desktop)
    0x16, 0x01, 0x80,  #   Logical Minimum (-32767)
    0x26, 0xFF, 0x7F,  #   Logical Maximum (32767)
    0x09, 0x30,        #   Usage (X)  steering
    0x09, 0x31,        #   Usage (Y)  throttle
    0x09, 0x32,        #   Usage (Z)  brake
    0x75, 0x10,        #   Report Size (16)
    0x95, 0x03,        #   Report Count (3)
    0x81, 0x02,        #   Input (Data, Variable, Absolute)
    0xC0,              # End Collection
))

usb_hid.enable((usb_hid.Device(
    report_descriptor=DESCRIPTOR, usage_page=0x01, usage=0x05,
    report_ids=(4,), in_report_lengths=(9,), out_report_lengths=(0,)),))
